import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, win32 } from 'node:path'

// Only fixed commands, generated values or references to environment variables go to PowerShell.
// Unix receives an argv array, including the unescaped hook settings as one argument.
export function nativeCommand(argv, platform = process.platform) {
  if (platform !== 'win32') return ['/usr/bin/env', ...argv]
  const shell = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  return [shell, '-NoProfile', '-NoLogo', '-Command', argv.join(' ')]
}

export function codexClient(url, fullAccess) {
  const args = ['codex', '--remote', url, '--remote-auth-token-env', 'EKKO_CODEX_AUTH']
  if (fullAccess) args.push('--dangerously-bypass-approvals-and-sandbox')
  return args
}

function claudeSettings(fullAccess, native) {
  const hook = { type: 'command', command: 'node', args: [join(import.meta.dirname, 'claude.mjs')] }
  const events = ['SessionStart', 'UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt']
  if (native) events.push('SessionEnd')
  const hooks = Object.fromEntries(events.map(event => [event, [{ hooks: [hook] }]]))
  hooks.SessionStart[0].hooks = [{ ...hook, async: true, timeout: 604800 }]
  return JSON.stringify(fullAccess ? { hooks, sandbox: { enabled: false } } : { hooks })
}

// A file path works in both Bash and PowerShell, including installations in paths with spaces.
// Only hook definitions and the requested sandbox setting go into this cache.
export function claudeSettingsPath(fullAccess) {
  const body = claudeSettings(fullAccess, true)
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 20)
  const dir = join(homedir(), '.cache', 'ekko')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'claude-' + hash + '.json')
  try {
    writeFileSync(file, body, { flag: 'wx', mode: 0o600 })
  } catch (err) {
    if (err.code !== 'EEXIST' || readFileSync(file, 'utf8') !== body) throw err
  }
  return file
}

export function terminalOptions({ provider, cwd, terminalId, bridge, scope, fullAccess }, platform = process.platform) {
  const env = {
    EKKO_BRIDGE: bridge, EKKO_TERMINAL_ID: terminalId, EKKO_WORKSPACE_ID: scope,
    EKKO_FULL_ACCESS: fullAccess ? '1' : null,
    CODEX_THREAD_ID: null, CODEX_SESSION_ID: null, CODEX_TOOL_CALL_ID: null,
    CLAUDE_CODE_SESSION_ID: null, CLAUDE_CODE_MESSAGING_SOCKET: null, CLAUDE_CODE_MESSAGING_TOKEN: null
  }
  function argument(name, value) {
    if (platform !== 'win32') return value
    env[name] = value
    return '$env:' + name
  }
  let argv
  if (provider === 'pi') {
    argv = ['pi', '-e', argument('EKKO_PI', join(import.meta.dirname, 'pi.mjs'))]
  } else if (provider === 'cc') {
    env.DISABLE_AUTOUPDATER = '1'
    let settings = claudeSettings(fullAccess, false)
    // PowerShell 5.1 can split even quoted JSON at spaces in an npm path.
    if (platform === 'win32') settings = settings.replaceAll(' ', '\\u0020').replaceAll('"', '\\"')
    env.EKKO_SESSION_ID = randomUUID()
    argv = ['claude', '--session-id', argument('EKKO_SESSION_ID', env.EKKO_SESSION_ID),
      '--settings', argument('EKKO_SETTINGS', settings)]
    if (fullAccess) argv.push('--dangerously-skip-permissions')
  } else {
    argv = ['node', argument('EKKO_CODEX', join(import.meta.dirname, 'codex.mjs'))]
  }
  const [shellPath, ...shellArgs] = nativeCommand(argv, platform)
  return {
    name: 'Ekko ' + provider + ' ' + terminalId.slice(0, 8),
    cwd, env, isTransient: true, shellPath, shellArgs
  }
}
