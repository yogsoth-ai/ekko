import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { join, resolve, isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { claimSession, pipeFor, workspacePipe, requests, uuid } from './pipe.mjs'
import { sessionServer } from './bridge.mjs'
import { findSession } from './existing.mjs'

function terminalOptions(vscode, provider, cwd, terminalId, bridge, scope) {
  const env = {
    EKKO_BRIDGE: bridge, EKKO_TERMINAL_ID: terminalId, EKKO_WORKSPACE_ID: scope,
    CODEX_THREAD_ID: null, CODEX_SESSION_ID: null, CODEX_TOOL_CALL_ID: null,
    CLAUDE_CODE_MESSAGING_SOCKET: null, CLAUDE_CODE_MESSAGING_TOKEN: null
  }
  let command
  if (provider === 'pi') {
    env.EKKO_PI = join(import.meta.dirname, 'pi.mjs')
    command = 'pi -e $env:EKKO_PI'
  } else if (provider === 'cc') {
    // Avoid a detached npm update check for every terminal in a batch.
    env.DISABLE_AUTOUPDATER = '1'
    const hook = { type: 'command', command: 'node', args: [join(import.meta.dirname, 'claude.mjs')] }
    const events = ['SessionStart', 'UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt']
    const hooks = Object.fromEntries(events.map(event => [event, [{ hooks: [hook] }]]))
    // The inbox remains a child of Claude for the session, with its own scoped credentials.
    hooks.SessionStart[0].hooks = [{ ...hook, async: true, timeout: 604800 }]
    // Windows PowerShell 5.1 can split even quoted JSON at spaces in an npm path.
    env.EKKO_SETTINGS = JSON.stringify({ hooks }).replaceAll(' ', '\\u0020').replaceAll('"', '\\"')
    env.EKKO_SESSION_ID = randomUUID()
    command = 'claude --session-id $env:EKKO_SESSION_ID --settings $env:EKKO_SETTINGS'
  } else {
    env.EKKO_CODEX = join(import.meta.dirname, 'codex.mjs')
    command = 'node $env:EKKO_CODEX'
  }
  return {
    name: 'Ekko ' + provider + ' ' + terminalId.slice(0, 8),
    iconPath: new vscode.ThemeIcon('gitlens-commit-view'),
    cwd, env, isTransient: true,
    shellPath: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    shellArgs: ['-NoProfile', '-NoLogo', '-Command', command]
  }
}

export function serve(vscode, scope, observe = () => {}, discover = findSession) {
  const terminals = new Map()
  const list = () => Array.from(terminals.values(), entry => entry.row).filter(Boolean)
  const closed = vscode.window.onDidCloseTerminal(terminal => terminals.get(terminal)?.exited())
  const inside = cwd => typeof cwd === 'string' && isAbsolute(cwd) && vscode.workspace.getWorkspaceFolder(vscode.Uri.file(resolve(cwd)))
  let stopped = false

  async function attach(sessionId, cwd, piFile) {
    if (!inside(cwd)) throw Error('Attach from a folder in this VS Code workspace')
    const current = list().find(row => row.sessionId === sessionId)
    if (current && !current.outbound) return current
    const native = await discover(sessionId, scope, piFile)
    if (!inside(native.cwd)) throw Error('Session is outside this VS Code workspace')
    if (stopped) throw Error('Workspace closed')
    if (current) {
      if (native.outbound) return current
      terminals.get(sessionId)?.close()
    }
    const cancel = new AbortController()
    const entry = { close }
    const messages = native.outbound ? requests((_, client) => {
      client.end(JSON.stringify({ error: native.outbound }))
    }) : sessionServer(sessionId, async text => {
      if (!await native.active()) {
        close()
        throw Error('Session closed')
      }
      return native.ask(text, cancel.signal)
    }, event => {
      if (entry.row) observe(list(), entry.row, event)
    }, native.provider === 'codex' ? '[Ekko] ' : '')
    const stop = requests(({ stop }, client) => {
      if (stop !== true) throw Error('Expected close')
      close()
      client.end(JSON.stringify({ reply: 'Detached ' + sessionId }))
    })
    let timer, claim
    function close() {
      if (cancel.signal.aborted) return
      cancel.abort()
      clearInterval(timer)
      claim?.close()
      stop.close()
      if (native.outbound) messages.close()
      else messages.shutdown()
      terminals.delete(sessionId)
      if (entry.row) observe(list())
      entry.row = undefined
    }
    if (terminals.has(sessionId)) throw Error('Session is already attaching')
    terminals.set(sessionId, entry)
    try {
      claim = claimSession(sessionId, scope)
      await once(claim, 'listening', { signal: cancel.signal })
      await once(stop.listen(pipeFor(scope, sessionId, 'close')), 'listening', { signal: cancel.signal })
      await once(messages.listen(pipeFor(scope, sessionId)), 'listening', { signal: cancel.signal })
      entry.row = { sessionId, provider: native.provider, terminalId: randomUUID(), attached: true, outbound: native.outbound }
      observe(list())
      if (native.active) timer = setInterval(async () => {
        if (!await native.active().catch(() => false)) close()
      }, 2500)
      return entry.row
    } catch (err) {
      close()
      if (err.code === 'EADDRINUSE') throw Error('Session ID already in use in another window')
      throw err
    }
  }

  async function start(provider, cwd, receipt) {
    if (!['codex', 'cc', 'pi'].includes(provider)) throw Error('Unknown agent')
    if (!inside(cwd)) {
      throw Error('Start agents from a folder in this VS Code workspace')
    }
    const terminalId = randomUUID()
    const bridge = '\\\\.\\pipe\\ekko-bridge-' + randomUUID()
    const listener = createServer()
    const entry = { close }
    let terminal, peer, server, claim
    let disposed = false, claimed = false
    const cancel = new AbortController()
    const exited = new Promise(resolve => {
      entry.exited = () => {
        terminals.delete(terminal)
        close(false)
        resolve()
      }
    })
    function close(dispose = true) {
      if (disposed) return
      disposed = true
      cancel.abort()
      clearTimeout(timeout)
      listener.close()
      server?.close()
      claim?.close()
      peer?.destroy()
      if (entry.row && !receipt.writableEnded) receipt.destroy()
      if (entry.row) {
        entry.row = undefined
        observe(list())
      }
      if (dispose) terminal?.dispose()
    }
    const timeout = setTimeout(() => close(), 60000)
    const abandon = () => close()
    function disconnected() {
      if (disposed) return
      // A failed adapter or a native session switch must not kill a user's open TUI.
      if (claimed) terminals.delete(terminal)
      close(!claimed)
    }
    receipt.once('close', abandon)
    try {
      await once(listener.listen(bridge), 'listening', { signal: cancel.signal })
      terminal = vscode.window.createTerminal(terminalOptions(vscode, provider, cwd, terminalId, bridge, scope))
      terminals.set(terminal, entry)
      const [connected] = await once(listener, 'connection', { signal: cancel.signal })
      peer = connected
      listener.close()
      peer.on('error', () => peer.destroy())
      peer.once('close', disconnected)
      const input = createInterface({ input: peer })
      input.on('error', disconnected)
      const [hello] = await once(input, 'line', { signal: cancel.signal })
      const { sessionId, error } = JSON.parse(hello)
      if (error) throw Error(error)
      const address = pipeFor(scope, sessionId, 'close')
      claim = claimSession(sessionId)
      await once(claim, 'listening', { signal: cancel.signal })
      server = requests(async ({ stop }, client) => {
        if (stop !== true) throw Error('Expected close')
        close()
        await exited
        client.end(JSON.stringify({ reply: 'Closed ' + sessionId }))
      })
      await once(server.listen(address), 'listening', { signal: cancel.signal })
      clearTimeout(timeout)
      entry.row = { provider, sessionId, terminalId }
      input.on('line', line => {
        if (!entry.row) return
        let event
        try { event = JSON.parse(line) } catch { return }
        observe(list(), entry.row, event)
      })
      observe(list())
      receipt.once('data', ack => {
        claimed = ack.toString() === '1'
        if (claimed) receipt.off('close', abandon)
        receipt.end()
      })
      receipt.write(JSON.stringify({ reply: sessionId }) + '\n')
    } catch (err) {
      close()
      if (err.name === 'AbortError') throw Error(provider + ' did not start. Check CLI setup and workspace trust.')
      if (err.code === 'EADDRINUSE') throw Error('Session ID already in use')
      throw err
    }
  }

  const server = requests(async (request, socket) => {
    if (request.list === true) {
      socket.end(JSON.stringify({ reply: list() }))
    } else if (request.chat === true) {
      // Invoking the status bar button via UI Automation blurs the terminal's IME input.
      await vscode.commands.executeCommand('ekko.openLiveChat')
      socket.end(JSON.stringify({ reply: true }))
    } else if (request.attach !== undefined) {
      if (typeof request.attach !== 'string' || !uuid.test(request.attach)) throw Error('Expected a session UUID')
      const sessionId = request.attach.toLowerCase()
      const reply = await attach(sessionId, request.cwd, request.piFile)
      socket.end(JSON.stringify({ reply }))
    } else {
      return start(request.provider, request.cwd, socket)
    }
  })
  server.on('error', err => console.error('Ekko workspace host:', err.message))
  server.listen(workspacePipe(scope))
  return {
    dispose() {
      stopped = true
      server.close()
      closed.dispose()
      for (const entry of terminals.values()) entry.close()
    }
  }
}
