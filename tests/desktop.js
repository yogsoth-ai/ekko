const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync, spawn } = require('node:child_process')
const { once } = require('node:events')

const root = path.resolve(__dirname, '..')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-desktop-'))
const code = process.platform === 'win32'
  ? path.resolve(path.dirname(execFileSync('where.exe', ['code.cmd'], { encoding: 'utf8' }).split(/\r?\n/)[0]), '..', 'Code.exe')
  : 'code'

async function launch(role) {
  const profile = path.join(temp, 'profile-' + role)
  const folder = path.join(temp, role === 'C' ? 'other' : 'project')
  fs.mkdirSync(folder, { recursive: true })
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true })
  fs.writeFileSync(path.join(profile, 'User/settings.json'), JSON.stringify({
    'terminal.integrated.enablePersistentSessions': false, 'workbench.startupEditor': 'none',
    'update.mode': 'none', 'extensions.autoUpdate': false, 'telemetry.telemetryLevel': 'off'
  }))
  const args = ['--new-window', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes',
    '--user-data-dir=' + profile, '--extensions-dir=' + path.join(profile, 'extensions'),
    '--extensionDevelopmentPath=' + root, '--extensionTestsPath=' + path.join(__dirname, 'window.js'), folder]
  const child = spawn(code, args, {
    env: { ...process.env, EKKO_TEST: temp, EKKO_ROLE: role, EKKO_NODE: process.execPath },
    stdio: 'ignore', windowsHide: true, timeout: 180000
  })
  await once(child, 'exit')
  const result = path.join(temp, role + '-result')
  if (!fs.existsSync(result)) throw Error('No result in ' + result)
  const output = fs.readFileSync(result, 'utf8')
  if (output !== 'passed') throw Error(role + ': ' + output)
  console.log('Window ' + role + ' passed')
}

async function main() {
  console.log('Desktop profiles:', temp)
  const fixture = path.join(temp, '@openai/codex/bin')
  fs.mkdirSync(fixture, { recursive: true })
  fs.copyFileSync(path.join(__dirname, 'terminal.js'), path.join(fixture, 'codex.js'))
  const results = await Promise.allSettled(['A', 'B', 'C'].map(launch))
  for (const result of results) if (result.status === 'rejected') throw result.reason
  await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}

main().catch(error => { console.error(error); process.exitCode = 1 })
