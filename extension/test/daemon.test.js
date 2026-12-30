'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { EventEmitter } = require('node:events')
const { randomUUID } = require('node:crypto')
const { startDaemon } = require('../daemon')
const { encodeFrame, createLineDecoder } = require('../daemon-protocol')
const { request: legacyRequest } = require('../../skills/ekko-chat/scripts/ekko.cjs')

function initProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-daemon-'))
  fs.mkdirSync(path.join(dir, 'channel'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'channel', 'ekko.db'), '')
  return dir
}

function fakeSessionPeer(agent, identity, changed, remove) {
  const session = new EventEmitter()
  session.pid = 42420
  session.done = false
  session.resizes = []
  session.inputs = []
  session.buffer = 'initial-screen\r\n'
  session.snapshot = () => session.buffer
  session.resize = (cols, rows) => session.resizes.push({ cols, rows })
  session.input = data => {
    session.inputs.push(data)
    session.buffer += data
    session.emit('data', data)
  }
  session.close = () => {
    if (session.done) return
    session.done = true
    session.emit('exit', '')
    remove()
  }
  session.dispose = () => session.close()
  const driver = {
    state: 'idle',
    deliver(_source, _body, notify) { notify('working') },
    release() {}
  }
  return {
    session,
    driver,
    identity,
    view: { tab: null, show() {}, restore() {}, rename() {} },
    detail: '',
    show() {},
    rename() {},
    close: () => session.close(),
    dispose: () => session.dispose()
  }
}

function connectRaw(pipe) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(pipe)
    const frames = []
    const waiters = []
    socket.setEncoding('utf8')
    socket.on('data', createLineDecoder(msg => {
      if (waiters.length) waiters.shift()(msg)
      else frames.push(msg)
    }))
    socket.once('error', reject)
    socket.once('connect', () => {
      resolve({
        socket,
        send(obj) { socket.write(encodeFrame(obj)) },
        next() {
          if (frames.length) return Promise.resolve(frames.shift())
          return new Promise(res => waiters.push(res))
        },
        close() { socket.destroy() }
      })
    })
  })
}

test('daemon multiplexes legacy ekko.cjs IPC, single-viewport resize, and survives client disconnect', async () => {
  const root = initProject()
  const pipe = process.platform === 'win32'
    ? '\\\\.\\pipe\\ekko-test-' + randomUUID()
    : path.join(root, 'test.sock')
  const peers = new Map()
  const daemon = await startDaemon({
    root,
    pipe,
    startPeer(agent, identity, changed, remove) {
      const peer = fakeSessionPeer(agent, identity, changed, remove)
      peers.set(agent.id, peer)
      return peer
    }
  })

  try {
    const clientA = await connectRaw(pipe)
    clientA.send({ type: 'hello', id: 1, clientId: 'vscode-1', role: 'human' })
    const welcomeA = await clientA.next()
    assert.equal(welcomeA.type, 'welcome')
    assert.equal(welcomeA.pid, process.pid)

    // Spawn a peer through daemon RPC.
    clientA.send({ type: 'rpc', id: 2, request: { type: 'new', cli: 'codex', name: 'Worker1' } })
    const spawned = await clientA.next()
    assert.equal(spawned.result.name, 'Worker1')
    const agentId = spawned.result.id
    const peer = peers.get(agentId)

    // Legacy ekko.cjs one-shot request works on the exact same pipe.
    const legacyMembers = await legacyRequest({ type: 'members' }, {
      EKKO_PIPE: pipe,
      EKKO_SESSION: peer.identity.EKKO_SESSION
    })
    assert.equal(legacyMembers.members.length, 1)
    assert.equal(legacyMembers.members[0].name, 'Worker1')

    // Client A attaches with 140x40 and becomes viewport owner.
    clientA.send({ type: 'attach', id: 3, sessionId: agentId, cols: 140, rows: 40 })
    const snapA = await clientA.next()
    assert.equal(snapA.type, 'pty.snapshot')
    assert.equal(snapA.ownerId, 'vscode-1')
    assert.equal(snapA.snapshot, 'initial-screen\r\n')
    assert.deepEqual(peer.session.resizes.at(-1), { cols: 140, rows: 40 })

    // Client B attaches narrow (60x18) without focus -> must NOT shrink PTY.
    const clientB = await connectRaw(pipe)
    clientB.send({ type: 'hello', id: 1, clientId: 'webview-2', role: 'human' })
    await clientB.next()
    clientB.send({ type: 'attach', id: 2, sessionId: agentId, cols: 60, rows: 18 })
    const snapB = await clientB.next()
    assert.equal(snapB.ownerId, 'vscode-1')
    assert.equal(peer.session.resizes.length, 1)

    // Abruptly kill Client A -> PTY stays alive and ownership falls back to Client B!
    clientA.close()
    await new Promise(r => setTimeout(r, 40))
    assert.equal(peer.session.done, false)
    assert.equal(daemon.room.agents.has(agentId), true)
    assert.deepEqual(peer.session.resizes.at(-1), { cols: 60, rows: 18 })

    // Client B receives live output after A disappeared.
    peer.session.input('still-running\r\n')
    const outB = await clientB.next()
    assert.equal(outB.type, 'pty.output')
    assert.equal(outB.data, 'still-running\r\n')

    clientB.close()
  } finally {
    await daemon.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
