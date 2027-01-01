import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { resolve, isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { listenLocal, ownerPipe, pipeFor, workspacePipe, requests, uuid } from './pipe.mjs'
import { terminalOptions } from './launch.mjs'
import { sessionServer } from './bridge.mjs'
import { channel } from './channel.mjs'
import { claudeSession, codexSession } from './existing.mjs'

export function serve(vscode, scope) {
  const host = createHost(scope, {
    contains: cwd => vscode.workspace.getWorkspaceFolder(vscode.Uri.file(cwd)),
    open: options => vscode.window.createTerminal({
      ...options, iconPath: new vscode.ThemeIcon('gitlens-commit-view')
    }),
    keepDisconnected: true
  })
  const closed = vscode.window.onDidCloseTerminal(host.closed)
  host.server.on('error', err => console.error('Ekko workspace host:', err.message))
  host.server.listen(workspacePipe(scope))
  return { dispose() { closed.dispose(); host.dispose() } }
}

export function createHost(scope, { contains, open, keepDisconnected = false }) {
  const terminals = new Map()
  const list = () => Array.from(terminals.values(), entry => entry.row).filter(Boolean)
  const chat = channel(list)
  const inside = cwd => typeof cwd === 'string' && isAbsolute(cwd) && contains(resolve(cwd))
  let stopped = false

  async function register({ attach: id, native: provider, cwd }) {
    if (!uuid.test(id) || !['codex', 'cc'].includes(provider)) throw Error('Expected a native Codex or Claude session')
    if (!inside(cwd)) throw Error('Run ekko attach in the target workspace')
    const current = list().find(row => row.sessionId === id)
    if (current) return current
    const native = provider === 'cc' ? await claudeSession(id, scope) : await codexSession(id)
    if (!inside(native.cwd)) throw Error('Session is outside this workspace. Attach in its original directory.')
    if (stopped || terminals.has(id)) throw Error('Session closed or already attaching')
    const cancel = new AbortController()
    const owner = requests((_, socket) => socket.end(JSON.stringify({ reply: scope })))
    const messages = sessionServer(id, async text => {
      if (!await native.active()) throw Error('Session closed')
      return native.ask(text, cancel.signal)
    }, event => chat.observe(id, event))
    const stop = requests(({ stop }, socket) => {
      if (stop !== true) throw Error('Expected detach')
      close()
      socket.end(JSON.stringify({ reply: 'Detached ' + id }))
    })
    const entry = { close }
    let timer
    function close() {
      if (cancel.signal.aborted) return
      cancel.abort()
      clearInterval(timer)
      terminals.delete(id)
      messages.shutdown()
      stop.close()
      owner.close()
    }
    terminals.set(id, entry)
    try {
      for (const [server, address] of [[owner, ownerPipe(id)], [stop, pipeFor(scope, id, 'close')],
        [messages, pipeFor(scope, id)]]) {
        await listenLocal(server, address, cancel.signal)
      }
      entry.row = { provider, sessionId: id, terminalId: '(attached)' }
      timer = setInterval(async () => {
        if (!await native.active().catch(() => false)) close()
      }, 1000)
      return entry.row
    } catch (err) {
      close()
      if (err.code === 'EADDRINUSE') throw Error('Session already attached in another workspace')
      throw err
    }
  }

  async function start({ provider, cwd, fullAccess }, receipt) {
    if (!['codex', 'cc', 'pi'].includes(provider)) throw Error('Unknown agent')
    if (!inside(cwd)) {
      throw Error('Start agents from a folder in this VS Code workspace')
    }
    const terminalId = randomUUID()
    const bridge = pipeFor(scope, terminalId, 'bridge')
    const listener = createServer()
    const entry = { close }
    let terminal, peer, server
    let disposed = false, claimed = false
    const cancel = new AbortController()
    const exited = new Promise(resolve => {
      entry.exited = error => {
        terminals.delete(terminal)
        entry.startError = error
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
      peer?.destroy()
      // An abruptly closed PTY may kill the adapter before Node unlinks its sockets.
      if (process.platform === 'linux') {
        if (entry.row) rmSync(pipeFor(scope, entry.row.sessionId), { force: true })
        if (provider === 'cc') rmSync(bridge + '-hooks', { force: true })
      }
      if (entry.row && !receipt.writableEnded) receipt.destroy()
      entry.row = undefined
      if (dispose) terminal?.dispose()
    }
    const timeout = setTimeout(() => close(), 60000)
    const abandon = () => close()
    function disconnected() {
      if (disposed) return
      // A failed adapter or a native session switch must not kill a user's open TUI.
      const keep = claimed && keepDisconnected
      if (keep) terminals.delete(terminal)
      close(!keep)
    }
    receipt.once('close', abandon)
    try {
      await once(listener.listen(bridge), 'listening', { signal: cancel.signal })
      terminal = open(terminalOptions({ provider, cwd, terminalId, bridge, scope, fullAccess: fullAccess === true }))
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
      server = requests(async ({ stop, detach }, client) => {
        if (stop !== true) throw Error('Expected close')
        if (detach) throw Error('This terminal was started by Ekko. Detach is only for native sessions.')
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
        chat.observe(sessionId, event)
      })
      receipt.once('data', ack => {
        claimed = ack.toString() === '1'
        if (claimed) receipt.off('close', abandon)
        receipt.end()
      })
      receipt.write(JSON.stringify({ reply: sessionId }) + '\n')
    } catch (err) {
      close()
      if (entry.startError) throw entry.startError
      if (err.name === 'AbortError') throw Error(provider + ' did not start. Check CLI setup and workspace trust.')
      if (err.code === 'EADDRINUSE') throw Error('Session ID already in use')
      throw err
    }
  }

  const server = requests(async (request, socket) => {
    if (request.list === true) {
      socket.end(JSON.stringify({ reply: list() }))
    } else if (request.chat === true) {
      socket.end(JSON.stringify({ reply: chat.snapshot() }))
    } else if (request.attach !== undefined) {
      socket.end(JSON.stringify({ reply: await register(request) }))
    } else {
      return start(request, socket)
    }
  })
  return {
    server,
    closed: (terminal, error) => terminals.get(terminal)?.exited(error),
    dispose() {
      stopped = true
      server.close()
      for (const entry of terminals.values()) entry.close()
    }
  }
}
