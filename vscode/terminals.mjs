import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { join, relative, isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { pipeFor, workspacePipe } from './pipe.mjs'

function requests(handle) {
  return createServer(socket => {
    socket.on('error', () => socket.destroy())
    const input = createInterface({ input: socket })
    input.on('error', () => socket.destroy())
    input.once('line', async line => {
      input.close()
      socket.resume()
      try {
        await handle(JSON.parse(line), socket)
      } catch (error) {
        socket.end(JSON.stringify({ error: error.message }))
      }
    })
  })
}

function terminalOptions(vscode, provider, cwd, terminalId, bridge) {
  const env = {
    EKKO_BRIDGE: bridge, EKKO_TERMINAL_ID: terminalId,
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

export function serve(vscode, root) {
  const terminals = new Map()
  const closed = vscode.window.onDidCloseTerminal(terminal => terminals.get(terminal)?.close(false))

  async function start(provider, cwd, receipt) {
    if (!['codex', 'cc', 'pi'].includes(provider)) throw Error('Unknown agent')
    const path = relative(root, cwd)
    if (!isAbsolute(cwd) || isAbsolute(path) || path.split(/[\\/]/)[0] === '..') throw Error('Outside workspace')
    const terminalId = randomUUID()
    const bridge = '\\\\.\\pipe\\ekko-bridge-' + randomUUID()
    const listener = createServer()
    const entry = { close }
    const clients = new Set()
    let terminal, peer, server, current
    let disposed = false
    const cancel = new AbortController()
    function close(dispose = true) {
      if (disposed) return
      disposed = true
      cancel.abort()
      clearTimeout(timeout)
      terminals.delete(terminal)
      listener.close()
      server?.close()
      peer?.destroy()
      for (const client of clients) client.end(JSON.stringify({ error: 'Session closed' }))
      if (dispose) terminal?.dispose()
    }
    const timeout = setTimeout(() => close(), 60000)
    const abandon = () => close()
    receipt.once('close', abandon)
    try {
      await once(listener.listen(bridge), 'listening', { signal: cancel.signal })
      terminal = vscode.window.createTerminal(terminalOptions(vscode, provider, cwd, terminalId, bridge))
      terminals.set(terminal, entry)
      const [connected] = await once(listener, 'connection', { signal: cancel.signal })
      peer = connected
      listener.close()
      peer.on('error', () => peer.destroy())
      peer.once('close', abandon)
      const input = createInterface({ input: peer })
      input.on('error', abandon)
      const [hello] = await once(input, 'line', { signal: cancel.signal })
      const { sessionId } = JSON.parse(hello)
      const address = pipeFor(sessionId)
      const queue = []
      function next() {
        if (current || disposed) return
        while (queue.length) {
          const { client, text } = queue.shift()
          if (client.destroyed) continue
          current = client
          peer.write(JSON.stringify({ text }) + '\n')
          break
        }
      }
      input.on('line', line => {
        if (!current) return
        clients.delete(current)
        current.end(line)
        current = undefined
        next()
      })
      server = requests(({ stop, text }, client) => {
        if (stop === true) {
          close()
          client.end(JSON.stringify({ reply: 'Closed ' + sessionId }))
          return
        }
        if (typeof text !== 'string' || !text.trim()) throw Error('Empty message')
        if (disposed) throw Error('Session closed')
        clients.add(client)
        queue.push({ client, text })
        next()
      })
      await once(server.listen(address), 'listening', { signal: cancel.signal })
      clearTimeout(timeout)
      entry.row = { provider, sessionId, terminalId }
      receipt.once('data', ack => {
        if (ack.toString() === '1') receipt.off('close', abandon)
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

  const server = requests((request, socket) => {
    if (request.list === true) {
      const reply = Array.from(terminals.values(), entry => entry.row).filter(Boolean)
      socket.end(JSON.stringify({ reply }))
    } else {
      return start(request.provider, request.cwd, socket)
    }
  })
  server.on('error', err => console.error('Ekko workspace host:', err.message))
  server.listen(workspacePipe(root))
  return {
    dispose() {
      server.close()
      closed.dispose()
      for (const entry of terminals.values()) entry.close()
    }
  }
}
