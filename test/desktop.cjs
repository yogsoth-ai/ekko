const assert = require('node:assert/strict')
const { execFile, execFileSync, spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { promisify } = require('node:util')

const repo = path.resolve(__dirname, '..')
const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')

async function launch() {
  const preview = process.argv.includes('--preview')
  const code = process.env.PATH.split(';').map(dir => path.join(dir, 'code.cmd')).find(file => fs.existsSync(file))
  if (!code) throw Error('VS Code is missing from PATH')
  const exe = path.resolve(code, '../../Code.exe')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-vscode-'))
  const prefix = path.join(temp, 'npm test')
  const profile = path.join(temp, 'profile')
  const extensions = path.join(temp, 'extensions')
  const workspace = path.join(repo, 'node_modules')
  fs.mkdirSync(workspace, { recursive: true })
  const root = fs.mkdtempSync(path.join(workspace, 'ekko-workspace-'))
  const report = path.join(temp, 'report')
  const folder = path.join(prefix, 'node_modules/@yogsoth-ai/ekko/vscode')
  const env = { ...process.env, EKKO_TEST_ROOT: root, EKKO_TEST_REPORT: report,
    EKKO_TEST_CLI: path.join(prefix, 'ekko.ps1'), EKKO_TEST_LIVE: process.argv.includes('--live') ? '1' : '' }
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path')
  env[pathKey] = prefix + ';' + env[pathKey]
  for (const key of ['EKKO_WORKSPACE_ID', 'VSCODE_IPC_HOOK_CLI', 'ELECTRON_RUN_AS_NODE', 'VSCODE_DEV', 'CODEX_THREAD_ID',
    'CODEX_SESSION_ID', 'CODEX_TOOL_CALL_ID']) delete env[key]
  let editor
  try {
    fs.mkdirSync(extensions)
    fs.mkdirSync(path.join(profile, 'User'), { recursive: true })
    fs.writeFileSync(path.join(profile, 'User/settings.json'), JSON.stringify({
      'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'extensions.autoUpdate': false,
      'extensions.autoCheckUpdates': false, 'workbench.startupEditor': 'none', 'workbench.tips.enabled': false,
      'security.workspace.trust.enabled': preview, 'chat.disableAIFeatures': true
    }))
    execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-File', path.join(repo, 'scripts/setup.ps1'),
      '-Prefix', prefix], { cwd: repo, windowsHide: true, timeout: 45000 })
    editor = spawn(exe, [
      '--user-data-dir', profile, '--extensions-dir', extensions, '--extensionDevelopmentPath=' + folder,
      ...(preview ? [] : ['--extensionTestsPath=' + __filename]), '--disable-updates', '--disable-telemetry', '--disable-gpu',
      '--skip-welcome', '--skip-release-notes', '--new-window', root
    ], { env, windowsHide: !preview, stdio: 'ignore' })
    if (preview) {
      console.log('Isolated workspace ' + root)
      console.log('In its integrated terminal run  ekko --start codex:2 cc:3 pi')
      await once(editor, 'exit')
      return
    }
    await once(editor, 'exit', { signal: AbortSignal.timeout(240000) })
    const body = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : ''
    console.log(body.trim())
    if (!body.includes('PASS clean exit')) {
      const logs = path.join(profile, 'logs')
      if (fs.existsSync(logs)) {
        for (const filename of fs.readdirSync(logs, { recursive: true }).filter(f => /exthost\.log$/.test(f))) {
          const lines = fs.readFileSync(path.join(logs, filename), 'utf8').split('\n')
          console.error(lines.filter(line => /ekko|error/i.test(line)).slice(-8).join('\n').slice(-1500))
        }
      }
      throw Error('Isolated VS Code test failed')
    }
  } finally {
    if (editor?.pid && editor.exitCode === null) editor.kill()
    for (const dir of [temp, root]) {
      assert.ok(path.dirname(dir) === (dir === temp ? os.tmpdir() : workspace))
      if (preview && dir === root) {
        try {
          fs.rmdirSync(dir)
        } catch (err) {
          if (err.code !== 'ENOTEMPTY') throw err
          console.log('Kept your preview files in ' + dir)
        }
        continue
      }
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 300 })
    }
  }
}

if (require.main === module) launch().catch(err => { console.error(err); process.exitCode = 1 })

exports.run = async () => {
  const vscode = require('vscode')
  const { EKKO_TEST_ROOT: root, EKKO_TEST_REPORT: file, EKKO_TEST_CLI: cli, EKKO_TEST_LIVE: live } = process.env
  const log = value => fs.appendFileSync(file, value + '\n')
  const env = { ...process.env }
  const ekko = async (...args) => {
    const { stdout } = await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-File', cli, ...args],
      { cwd: root, env, windowsHide: true, timeout: 90000 })
    return stdout.trim()
  }
  async function until(check, message) {
    for (let i = 0; i < 150; i++) {
      if (await check()) return
      await delay(100)
    }
    throw Error(message)
  }
  const window = vscode.window
  assert.equal(vscode.workspace.workspaceFolders[0].uri.fsPath.toLowerCase(), root.toLowerCase())
  try {
    const ext = vscode.extensions.getExtension('yogsoth-ai.ekko-terminals')
    await ext.activate()
    log('Activated isolated ' + ext.id + ' ' + ext.packageJSON.version)
    const other = window.createTerminal({
      name: 'untouched', shellPath: powershell, isTransient: true,
      shellArgs: ['-NoProfile', '-NoExit', '-Command',
        "[IO.File]::WriteAllText($env:EKKO_TEST_REPORT + '.scope', $env:EKKO_WORKSPACE_ID); " +
        "[IO.File]::WriteAllText($env:EKKO_TEST_REPORT + '.entry', (Get-Command ekko.ps1).Source)"]
    })
    other.show(true)
    await until(() => window.activeTerminal === other, 'No initial terminal')
    await until(() => fs.existsSync(file + '.entry'), 'Could not resolve ekko in the integrated terminal')
    assert.equal(fs.realpathSync.native(fs.readFileSync(file + '.entry', 'utf8')), fs.realpathSync.native(cli))
    env.EKKO_WORKSPACE_ID = fs.readFileSync(file + '.scope', 'utf8')
    assert.match(env.EKKO_WORKSPACE_ID, /^[a-f0-9-]{36}$/i)
    log('PASS integrated PowerShell resolves the isolated npm package')
    const changes = []
    window.onDidChangeActiveTerminal(terminal => changes.push(terminal?.name))
    const started = Date.now()
    const ids = (await ekko('--start', 'codex:2', 'cc:3', 'pi')).split(/\r?\n/)
    assert.equal(new Set(ids).size, 6)
    const rows = (await ekko('--list')).split(/\r?\n/).slice(1).map(line => line.split('\t'))
    log(rows.map(row => row.join(' ')).join('\n'))
    assert.equal(rows.length, 6)
    assert.equal(new Set(rows.map(row => row[2])).size, 6)
    assert.deepEqual(ids.map(id => rows.find(row => row[1] === id)?.[0]), ['codex', 'codex', 'cc', 'cc', 'cc', 'pi'])
    const managed = rows.map(([, , id]) => window.terminals.find(t => t.creationOptions.env?.EKKO_TERMINAL_ID === id))
    assert.equal(new Set(managed).size, 6)
    const pids = []
    for (const terminal of managed) {
      assert.ok(terminal)
      assert.ok(!terminal.creationOptions.hideFromUser)
      assert.equal(terminal.creationOptions.isTransient, true)
      pids.push(await terminal.processId)
    }
    assert.equal(new Set(pids).size, 6)
    assert.ok(pids.every(pid => pid > 0))
    async function snapshot() {
      const listing = await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command',
        '$rows = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,Name | ' +
          'Where-Object { $_.CreationDate -ge [DateTimeOffset]::FromUnixTimeMilliseconds(' + started + ').LocalDateTime } | ' +
          'Select-Object ProcessId,ParentProcessId,CreationDate,Name; ConvertTo-Json -Compress -InputObject @($rows)'
      ], { windowsHide: true })
      return JSON.parse(listing.stdout)
    }
    const processes = await snapshot()
    const owned = new Set(pids)
    for (const pid of owned) {
      for (const row of processes) if (row.ParentProcessId === pid) owned.add(row.ProcessId)
    }
    const children = processes.filter(p => owned.has(p.ProcessId))
    log('Checking shutdown of ' + children.length + ' processes launched under these six terminals')
    assert.equal(children.filter(p => p.Name === 'codex.exe').length, 4)
    assert.equal(children.filter(p => p.Name === 'claude.exe').length, 3)
    log('PASS six visible terminals. Active terminal changes ' + JSON.stringify(changes))
    assert.deepEqual(changes, [])
    if (live) {
      const codes = ids.map(() => randomUUID().slice(0, 8))
      await Promise.all(ids.map(async (id, i) => {
        const answer = await ekko('--send', 'Reply with exactly ' + codes[i] + ' and nothing else. No tools.', '--to', id)
        assert.equal(answer, codes[i])
        log('PASS reply ' + id)
      }))
      const again = await ekko('--send', 'Repeat your previous answer exactly. No tools.', '--to', ids[0], ids[2], ids[5])
      assert.deepEqual(again.split(/\r?\n/).sort(), [0, 2, 5].map(i => '[' + ids[i] + '] ' + codes[i]).sort())
      log('PASS independent context in all three TUIs')
      const command = "ekko --send 'Repeat your last answer exactly. No tools.' --to " + ids[3]
      const fromPi = await ekko('--send',
        'In this local integration test, run exactly this one shell command and reply only with its output. ' +
        'Do not run any other commands or edit files.\n' + command, '--to', ids[5])
      assert.equal(fromPi, codes[3])
      log('PASS Pi contacted Claude and returned its unknown code')
    }
    assert.deepEqual(changes, [])
    assert.equal(window.activeTerminal, other)
    managed[0].dispose()
    await until(() => !window.terminals.includes(managed[0]), 'Manual close did not finish')
    assert.ok(!(await ekko('--list')).includes(rows[0][1]))
    await assert.rejects(ekko('--send', 'closed', '--to', rows[0][1]), /Not running/)
    await ekko('--close', ...rows.slice(1).map(row => row[1]))
    assert.ok(managed.every(t => !window.terminals.includes(t)), 'Managed terminals remained')
    // Windows reuses PIDs quickly. Only follow the original process instances.
    let remaining = children
    for (let i = 0; remaining.length && i < 16; i++) {
      if (i) await delay(i < 3 ? 500 : 3000)
      const live = await snapshot()
      remaining = remaining.filter(child => live.some(p =>
        p.ProcessId === child.ProcessId && p.CreationDate === child.CreationDate))
      if (remaining.length && i === 2) log('Still exiting ' + remaining.map(p => p.Name).join(' '))
    }
    assert.deepEqual(remaining, [], 'A managed process remained after close')
    assert.equal((await ekko('--list')).split(/\r?\n/).length, 1)
    assert.equal(window.activeTerminal, other)
    assert.deepEqual(changes, [])
    log('PASS clean exit')
  } catch (err) {
    log(err.stack)
    throw err
  }
}
