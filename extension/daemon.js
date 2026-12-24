'use strict'

const net = require('node:net')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const { Room } = require('./room')
const { Session } = require('./session')
const { environment } = require('./terminal')
const { executable } = require('./launch')
const { endpoint } = require('./bridge')
const { ViewportArbiter } = require('./viewport')
const { LeaseStore } = require('./lease')
const {
  PROTOCOL_VERSION,
  encodeFrame,
  isLegacyRequest,
  isClientFrame,
  createLineDecoder
} = require('./daemon-protocol')

async function cleanStaleUnixSocket(pipePath) {
  if (process.platform === 'win32') return
  if (!fs.existsSync(pipePath)) return
  const alive = await new Promise(resolve => {
    const probe = net.createConnection(pipePath)
    probe.setTimeout(500, () => {
      probe.destroy()
      resolve(false)
    })
    probe.once('connect', () => {
      probe.destroy()
      resolve(true)
    })
    probe.once('error', () => {
      probe.destroy()
      resolve(false)
    })
  })
  if (alive) {
    throw Object.assign(new Error('Ekko daemon already running on ' + pipePath), { code: 'EADDRINUSE' })
  }
  try { fs.unlinkSync(pipePath) } catch {}
}

function defaultStartPeer(extensionRoot, pipe) {
  return function startHeadlessPeer(agent, identity, changed, remove) {
    const { file, prefix } = executable(agent.cli)
    const session = new Session(
      agent.cli,
      {
        file,
        args: [...prefix, ...agent.args],
        cwd: identity.EKKO_ROOT,
        initialTask: agent.args.at(-1),
        env: environment(identity, pipe, extensionRoot)
      },
      changed
    )
    session.once('exit', () => remove())
    const view = {
      tab: null,
      show() {},
      restore() {},
      rename() {}
    }
    return {
      session,
      driver: session.driver,
      view,
      get detail() {
        return session.driver.state === 'blocked' ? '打开终端检查确认、登录或未识别的输入框' : ''
      },
      show() {},
      rename() {},
      close: () => session.close(),
      dispose: () => session.dispose()
    }
  }
}

async function startDaemon({
  root,
  pipe,
  extensionRoot = __dirname,
  startPeer,
  isAlive
} = {}) {
  if (!root) throw new Error('root directory is required')
  const socketTarget = pipe || endpoint(root)
  await cleanStaleUnixSocket(socketTarget)

  const viewport = new ViewportArbiter()
  const clients = new Set()
  let eventSeq = 0
  let notifyTimer = null
  let closed = false

  function broadcastState() {
    if (closed) return
    eventSeq += 1
    const payload = encodeFrame({
      type: 'state',
      seq: eventSeq,
      state: room.state(),
      leases: leases.list()
    })
    for (const conn of clients) {
      if (conn.subscribed && !conn.socket.destroyed) {
        try { conn.socket.write(payload) } catch {}
      }
    }
  }

  function scheduleBroadcast() {
    if (closed || notifyTimer) return
    notifyTimer = setTimeout(() => {
      notifyTimer = null
      broadcastState()
    }, 15)
    notifyTimer.unref?.()
  }

  const peerStarter = startPeer
    ? (agent, identity, changed, remove) => startPeer(agent, identity, changed, remove, socketTarget)
    : defaultStartPeer(extensionRoot, socketTarget)

  const room = new Room(
    root,
    (agent, identity, changed, remove) => {
      const wrappedRemove = () => {
        viewport.clearSession(agent.id)
        remove()
      }
      return peerStarter(agent, identity, changed, wrappedRemove)
    },
    scheduleBroadcast
  )

  const leases = new LeaseStore(room.history.db, { isAlive })

  function send(conn, frame) {
    if (!conn.socket.destroyed) {
      try { conn.socket.write(encodeFrame(frame)) } catch {}
    }
  }

  function detachSession(conn, sessionId) {
    const binding = conn.attachments.get(sessionId)
    if (!binding) return { ownerId: viewport.inspect(sessionId).ownerId, applied: null }
    conn.attachments.delete(sessionId)
    binding.session.off('data', binding.onData)
    binding.session.off('exit', binding.onExit)
    const result = viewport.detach(sessionId, conn.id)
    if (result.applied && !binding.session.done) {
      binding.session.resize(result.applied.cols, result.applied.rows)
    }
    return result
  }

  function cleanupClient(conn) {
    clients.delete(conn)
    for (const [sessionId, binding] of [...conn.attachments.entries()]) {
      binding.session.off('data', binding.onData)
      binding.session.off('exit', binding.onExit)
      conn.attachments.delete(sessionId)
    }
    const changes = viewport.detachViewer(conn.id)
    for (const change of changes) {
      if (!change.applied) continue
      const agent = room.agents.get(change.sessionId)
      if (agent?.peer?.session && !agent.peer.session.done) {
        agent.peer.session.resize(change.applied.cols, change.applied.rows)
      }
    }
  }

  function handleRpc(conn, msg) {
    const req = msg.request
    if (!req || typeof req !== 'object') throw new Error('missing request payload')

    if (req.type === 'lease.claim') return leases.claim(req)
    if (req.type === 'lease.release') return leases.release(req)
    if (req.type === 'lease.markClosing') return leases.markClosing(req.taskId, req.sessionId)
    if (req.type === 'lease.get') return leases.get(req.taskId)
    if (req.type === 'lease.list') return { leases: leases.list() }
    if (req.type === 'viewport.inspect') return viewport.inspect(req.sessionId)

    const actor = msg.token ? room.authenticate(msg.token) : (conn.role === 'human' ? 'human' : null)
    if (!actor) throw new Error('missing authentication for rpc')
    return room.dispatch(actor, req)
  }

  function handleClientFrame(conn, msg) {
    if (!isClientFrame(msg)) {
      return send(conn, { type: 'reply', id: msg.id, error: 'unsupported frame type', code: 'ERR_UNSUPPORTED' })
    }
    try {
      if (msg.type === 'hello') {
        conn.id = typeof msg.clientId === 'string' && msg.clientId ? msg.clientId : randomUUID()
        conn.role = msg.role === 'human' ? 'human' : 'viewer'
        conn.persistent = true
        conn.socket.setTimeout(0)
        return send(conn, {
          type: 'welcome',
          id: msg.id,
          protocol: PROTOCOL_VERSION,
          clientId: conn.id,
          pid: process.pid,
          root,
          pipe: socketTarget,
          seq: eventSeq
        })
      }
      if (!conn.persistent) {
        throw Object.assign(new Error('send hello before stream frames'), { code: 'ERR_NO_HELLO' })
      }
      if (msg.type === 'ping') {
        return send(conn, { type: 'pong', id: msg.id, pid: process.pid, seq: eventSeq })
      }
      if (msg.type === 'subscribe') {
        conn.subscribed = true
        return send(conn, {
          type: 'state',
          id: msg.id,
          seq: eventSeq,
          state: room.state(),
          leases: leases.list()
        })
      }
      if (msg.type === 'unsubscribe') {
        conn.subscribed = false
        return send(conn, { type: 'reply', id: msg.id, result: { subscribed: false } })
      }
      if (msg.type === 'rpc') {
        const result = handleRpc(conn, msg)
        return send(conn, { type: 'reply', id: msg.id, result })
      }
      if (msg.type === 'attach') {
        const agent = room.member(msg.sessionId)
        const session = agent.peer.session
        if (!session) throw new Error('session does not expose a PTY stream')
        if (conn.attachments.has(msg.sessionId)) detachSession(conn, msg.sessionId)
        const attachRes = viewport.attach(msg.sessionId, conn.id, {
          cols: msg.cols,
          rows: msg.rows,
          kind: conn.role,
          focus: !!msg.focus
        })
        if (attachRes.applied) session.resize(attachRes.applied.cols, attachRes.applied.rows)
        const onData = data => send(conn, { type: 'pty.output', sessionId: msg.sessionId, data })
        const onExit = reason => {
          conn.attachments.delete(msg.sessionId)
          send(conn, { type: 'pty.exit', sessionId: msg.sessionId, reason: reason || '' })
        }
        session.on('data', onData)
        session.once('exit', onExit)
        conn.attachments.set(msg.sessionId, { session, onData, onExit })
        return send(conn, {
          type: 'pty.snapshot',
          id: msg.id,
          sessionId: msg.sessionId,
          pid: session.pid || null,
          ownerId: attachRes.ownerId,
          state: agent.peer.driver.state,
          snapshot: session.snapshot()
        })
      }
      if (msg.type === 'detach') {
        const res = detachSession(conn, msg.sessionId)
        return send(conn, { type: 'reply', id: msg.id, result: { detached: true, ...res } })
      }
      if (msg.type === 'focus') {
        const agent = room.member(msg.sessionId)
        const res = viewport.focus(msg.sessionId, conn.id)
        if (res.applied && agent.peer.session && !agent.peer.session.done) {
          agent.peer.session.resize(res.applied.cols, res.applied.rows)
        }
        return send(conn, { type: 'reply', id: msg.id, result: res })
      }
      if (msg.type === 'resize') {
        const agent = room.member(msg.sessionId)
        const res = viewport.resize(msg.sessionId, conn.id, msg.cols, msg.rows)
        if (!res.ignored && res.applied && agent.peer.session && !agent.peer.session.done) {
          agent.peer.session.resize(res.applied.cols, res.applied.rows)
        }
        if (msg.id !== undefined) return send(conn, { type: 'reply', id: msg.id, result: res })
        return
      }
      if (msg.type === 'input') {
        if (conn.role !== 'human') throw Object.assign(new Error('only human clients can inject raw input'), { code: 'ERR_FORBIDDEN' })
        const binding = conn.attachments.get(msg.sessionId)
        if (!binding) throw new Error('attach before sending input')
        if (typeof msg.data === 'string') binding.session.input(msg.data)
        if (msg.id !== undefined) return send(conn, { type: 'reply', id: msg.id, result: { ok: true } })
        return
      }
      if (msg.type === 'shutdown') {
        if (conn.role !== 'human') throw Object.assign(new Error('only human clients can shut down daemon'), { code: 'ERR_FORBIDDEN' })
        send(conn, { type: 'reply', id: msg.id, result: { shuttingDown: true } })
        setImmediate(() => close())
      }
    } catch (error) {
      send(conn, { type: 'reply', id: msg.id, error: error.message, code: error.code || 'ERR_RPC' })
    }
  }

  const server = net.createServer(socket => {
    const conn = {
      id: randomUUID(),
      role: 'viewer',
      socket,
      persistent: false,
      subscribed: false,
      attachments: new Map()
    }
    clients.add(conn)
    socket.setEncoding('utf8')
    socket.setTimeout(5000, () => {
      if (!conn.persistent) socket.destroy()
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => cleanupClient(conn))

    const push = createLineDecoder(
      msg => {
        if (!conn.persistent && isLegacyRequest(msg)) {
          socket.removeAllListeners('data')
          try {
            const result = room.dispatch(room.authenticate(msg.token), msg.request)
            socket.end(JSON.stringify({ result }))
          } catch (error) {
            socket.end(JSON.stringify({ error: error.message }))
          }
          return
        }
        handleClientFrame(conn, msg)
      },
      error => {
        if (!conn.persistent) {
          try { socket.end(JSON.stringify({ error: error.message })) } catch {}
        } else {
          send(conn, { type: 'error', error: error.message, code: error.code })
          socket.destroy()
        }
      }
    )
    socket.on('data', push)
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketTarget, () => {
      server.off('error', reject)
      resolve()
    })
  })

  async function close() {
    if (closed) return
    closed = true
    clearTimeout(notifyTimer)
    notifyTimer = null
    for (const conn of [...clients]) {
      cleanupClient(conn)
      conn.socket.destroy()
    }
    await new Promise(resolve => server.close(() => resolve()))
    room.dispose()
    if (process.platform !== 'win32') {
      try { fs.unlinkSync(socketTarget) } catch {}
    }
  }

  return {
    root,
    pipe: socketTarget,
    room,
    viewport,
    leases,
    get seq() { return eventSeq },
    close
  }
}

module.exports = { startDaemon, cleanStaleUnixSocket }
