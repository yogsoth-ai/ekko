import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { cpSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { dirname, isAbsolute, join } from 'node:path'
import { test } from 'node:test'
import { pipeFor, workspacePipe } from '../vscode/pipe.mjs'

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
  mkdirSync(join(folder, 'cli'))
  writeFileSync(join(folder, 'cli/ekko'), '')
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
  assert.equal(env.PATH, join(folder, 'cli') + ':')
  const { stdout } = await exec(process.execPath, [entry, '--list'], { env: { ...process.env, ...env } })
  assert.match(stdout, /^AGENT\tSESSION UUID/)
})
