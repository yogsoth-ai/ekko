import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { dirname, isAbsolute, join } from 'node:path'
import { test } from 'node:test'
import { directoryScope, pipeFor, workspacePipe } from '../vscode/pipe.mjs'

const onLinux = { skip: process.platform !== 'linux' }
const entry = join(import.meta.dirname, '../bin/ekko.mjs')
const exec = promisify(execFile)

test('workspace, bridge and session sockets use a short, private Linux directory', onLinux, () => {
  const scope = randomUUID()
  const id = randomUUID()
  const addresses = [workspacePipe(scope), pipeFor(scope, id), pipeFor(scope, id, 'bridge'), pipeFor(scope, id, 'close')]
  assert.equal(new Set(addresses).size, 4)
  for (const address of addresses) {
    assert.ok(isAbsolute(address))
    assert.ok(Buffer.byteLength(address + '-hooks') <= 107)
    const dir = lstatSync(dirname(address))
    assert.ok(dir.isDirectory())
    assert.equal(dir.uid, process.getuid())
    assert.equal(dir.mode & 0o077, 0)
  }
})

test('Linux launches native tools with argv while Windows keeps PowerShell quoting', async () => {
  const { terminalOptions, codexClient } = await import('../vscode/launch.mjs')
  const request = { cwd: '/project with spaces', terminalId: randomUUID(), scope: randomUUID(), bridge: 'local' }
  const launch = (provider, platform, fullAccess = false) => terminalOptions({ ...request, provider, fullAccess }, platform)
  const linux = launch('cc', 'linux', true)
  assert.equal(linux.shellPath, '/usr/bin/env')
  assert.equal(linux.shellArgs[0], 'claude')
  assert.ok(linux.shellArgs.includes('--dangerously-skip-permissions'))
  assert.equal(linux.shellArgs[linux.shellArgs.indexOf('--session-id') + 1], linux.env.EKKO_SESSION_ID)
  const settings = JSON.parse(linux.shellArgs[linux.shellArgs.indexOf('--settings') + 1])
  assert.equal(settings.sandbox.enabled, false)
  assert.equal(settings.hooks.SessionStart[0].hooks[0].async, true)
  assert.equal(settings.hooks.Stop[0].hooks[0].args.length, 1)
  assert.equal(launch('pi', 'linux').shellArgs[0], 'pi')
  const win = launch('cc', 'win32', true)
  assert.match(win.shellPath, /WindowsPowerShell\\v1\.0\\powershell\.exe$/)
  assert.match(win.shellArgs.at(-1), /claude --session-id \$env:EKKO_SESSION_ID --settings \$env:EKKO_SETTINGS --dangerously-skip-permissions/)
  assert.ok(!win.shellArgs.at(-1).includes('hooks'))
  assert.equal(JSON.parse(win.env.EKKO_SETTINGS.replaceAll('\\"', '"')).sandbox.enabled, false)
  assert.equal(launch('codex', 'win32').shellArgs.at(-1), 'node $env:EKKO_CODEX')
  assert.equal(launch('pi', 'win32').shellArgs.at(-1), 'pi -e $env:EKKO_PI')
  assert.ok(codexClient('ws://127.0.0.1:1', true).includes('--dangerously-bypass-approvals-and-sandbox'))
  assert.ok(!codexClient('ws://127.0.0.1:1', false).includes('--dangerously-bypass-approvals-and-sandbox'))
})

test('a trusted Linux Remote window exposes its own backend and CLI to new terminals', onLinux, async t => {
  const folder = mkdtempSync(join(tmpdir(), 'Ekko Remote '))
  const subscriptions = []
  t.after(() => {
    for (const sub of subscriptions) sub.dispose()
    rmSync(folder, { recursive: true, force: true })
  })
  cpSync(join(import.meta.dirname, '../vscode'), folder, { recursive: true })
  mkdirSync(join(folder, 'node_modules'))
  mkdirSync(join(folder, 'cli/bin'), { recursive: true })
  writeFileSync(join(folder, 'cli/bin/ekko'), '')
  const binding = join(folder, 'node_modules/vscode.js')
  writeFileSync(binding, 'module.exports = {}')
  const require = createRequire(import.meta.url)
  const vscode = require(binding)
  vscode.env = { remoteName: 'ssh-remote' }
  vscode.workspace = { isTrusted: false }
  vscode.window = {
    onDidCloseTerminal: () => ({ dispose() {} }),
    createOutputChannel: () => ({ info() {}, dispose() {} })
  }
  const env = {}
  const context = {
    extensionPath: folder, subscriptions, extension: { packageJSON: require(join(folder, 'package.json')) },
    environmentVariableCollection: {
      replace(key, value) { env[key] = value },
      prepend(key, value) { env[key] = value + (env[key] || '') }
    }
  }
  const { activate } = require(join(folder, 'extension.cjs'))
  await activate(context)
  assert.ok(!env.EKKO_WORKSPACE_ID)
  vscode.workspace.isTrusted = true
  await activate(context)
  assert.ok(env.EKKO_WORKSPACE_ID)
  assert.equal(env.PATH, join(folder, 'cli/bin') + ':')
  const { stdout } = await exec(process.execPath, [entry, '--list'], { env: { ...process.env, ...env } })
  assert.match(stdout, /^AGENT\tSESSION UUID/)
})

test('without a window, native terminals share only their launch directory and exit on close', onLinux, async t => {
  const root = mkdtempSync(join(tmpdir(), 'ekko CLI '))
  const second = join(root, 'other folder')
  mkdirSync(second)
  const env = { ...process.env, PATH: root + ':' + process.env.PATH }
  delete env.EKKO_WORKSPACE_ID
  const run = async (cwd, ...args) =>
    (await exec(process.execPath, [entry, ...args], { cwd, env, timeout: 10000 })).stdout.trim()
  const ids = []
  t.after(async () => {
    if (ids.length) await run(root, '--close', ...ids).catch(() => {})
    rmSync(root, { force: true, recursive: true })
  })
  // The Pi CLI is external. Exercise its real Ekko extension, session start, delivery and settlement.
  writeFileSync(join(root, 'pi'), [
    '#!/usr/bin/env node',
    'const events = {}',
    'const id = require("node:crypto").randomUUID()',
    'import(process.argv[3]).then(({ default: register }) => {',
    '  register({',
    '    on: (name, fn) => { events[name] = fn },',
    '    sendMessage({ content }) {',
    '      if (content.endsWith("] crash")) process.kill(process.pid, "SIGKILL")',
    '      const text = [id, process.stdin.isTTY, content].join(" ")',
    '      events.message_end({ message: { role: "assistant", content: [{ type: "text", text }] } })',
    '      events.agent_settled()',
    '    }',
    '  })',
    '  events.session_start(null, { sessionManager: { getSessionId: () => id }, isIdle: () => true })',
    '})'
  ].join('\n'), { mode: 0o700 })
  const batch = await run(root, '--start', 'pi:2')
  ids.push(...batch.split(/\r?\n/))
  assert.equal(new Set(ids).size, 2)
  const listing = await run(root, '--list')
  assert.equal(listing.split(/\r?\n/).length, 3)
  assert.ok(ids.every(id => listing.includes(id)))
  assert.equal((await run(second, '--list')).split(/\r?\n/).length, 1)
  await assert.rejects(run(second, '--send', 'other', '--to', ids[0]), /Not running/)
  const message = '字 "hello"\n$(false)'
  assert.equal(await run(root, '--send', message, '--to', ids[0].slice(0, 12)), ids[0] + ' true [FROM=cli | VIA=Ekko] ' + message)
  assert.deepEqual(JSON.parse(await run(second, 'chat', '--json')), { agents: [], messages: [] })
  await assert.rejects(run(root, '--send', 'crash', '--to', ids[1]), /disconnect|closed/i)
  await run(root, '--close', ids[0])
  assert.equal((await run(root, '--list')).split(/\r?\n/).length, 1)
  for (const id of ids) assert.ok(!existsSync(pipeFor(directoryScope(root), id)), 'stale session socket')
  await assert.rejects(run(root, '--send', 'closed', '--to', ids[0]), /Not running/)
  ids.length = 0
})

test('a missing tmux reports the dependency and leaves no registered session', onLinux, async t => {
  const root = mkdtempSync(join(tmpdir(), 'ekko empty '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const env = { ...process.env, PATH: root }
  delete env.EKKO_WORKSPACE_ID
  await assert.rejects(exec(process.execPath, [entry, '--start', 'codex'], { cwd: root, env, timeout: 5000 }), /tmux/)
  const { stdout } = await exec(process.execPath, [entry, '--list'], { cwd: root, env })
  assert.equal(stdout.trim().split(/\r?\n/).length, 1)
})

test('npm setup installs a usable Linux command and a relocatable workspace with spaces', onLinux, async t => {
  const root = mkdtempSync(join(tmpdir(), 'Ekko install '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = join(import.meta.dirname, '..')
  const prefix = join(root, 'user prefix')
  const setup = (target, ...args) => exec('npm', ['run', target, '--', ...args], { cwd })
  await setup('setup', prefix)
  const { stdout } = await exec(join(prefix, 'bin/ekko'), ['--help'], { cwd: root })
  assert.match(stdout, /--start.*--full-access/)
  await setup('setup:workspace', root)
  const extension = join(root, '.vscode/extensions/ekko-terminals')
  const manifest = createRequire(import.meta.url)(join(extension, 'package.json'))
  assert.ok(existsSync(join(extension, manifest.main)))
  assert.equal(manifest.publisher, 'yogsoth-ai')
  const cmd = join(extension, 'cli/bin/ekko')
  assert.equal((await exec(cmd, ['--help'], { cwd: root })).stdout, stdout)
  await setup('setup:workspace', root)
  const other = join(root, 'other')
  mkdirSync(join(other, '.vscode/extensions/ekko-terminals'), { recursive: true })
  await assert.rejects(setup('setup:workspace', other), /another extension/i)
  const external = join(root, 'external')
  mkdirSync(external)
  symlinkSync(other, join(external, '.vscode'))
  await assert.rejects(setup('setup:workspace', external), /link/i)
  assert.ok(!existsSync(join(other, 'extensions')))
})
