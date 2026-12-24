'use strict'

const net = require('node:net')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { EventEmitter } = require('node:events')
const { randomUUID } = require('node:crypto')
const { endpoint } = require('./bridge')
const { encodeFrame, createLineDecoder } = require('./daemon-protocol')

class DaemonClient extends EventEmitter {
  constructor(pipe, { clientId = randomUUID(), role = 'human', timeoutMs = 8000 } = {}) {
    super()
    this.pipe = pipe
    this.clientId = clientId
    this.role = role
    this.timeoutMs = timeoutMs
    this.socket = null
    this.nextId = 0
    this.pending = new Map()
    this.connected = false
  }

  connect() {
    if (this.connected) return Promise.resolve(this.welcome)
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(this.pipe)
      this.socket = socket
      let settled = false
      const failEarly = error => {
        if (settled) return
        settled = true
        socket.destroy()
        reject(error)
      }
      socket.once('error', failEarly)
      socket.setEncoding('utf8')
      socket.on('data', createLineDecoder(
        frame => this._onFrame(frame),
        error => {
          this.emit('error', error)
          socket.destroy()
        }
      ))
      socket.on('close', () => {
        this.connected = false
        for (const entry of this.pending.values()) {
          clearTimeout(entry.timer)
          entry.reject(Object.assign(new Error('daemon connection closed'), { code: 'ERR_DISCONNECTED' }))
        }
        this.pending.clear()
        this.emit('close')
      })
      socket.once('connect', () => {
        socket.off('error', failEarly)
        socket.on('error', err => this.emit('error', err))
        this._request({ type: 'hello', clientId: this.clientId, role: this.role })
          .then(welcome => {
            this.connected = true
            this.welcome = welcome
            settled = true
            resolve(welcome)
          })
          .catch(failEarly)
      })
    })
  }

  _onFrame(frame) {
    if (frame.id !== undefined && this.pending.has(frame.id)) {
      const entry = this.pending.get(frame.id)
      this.pending.delete(frame.id)
      clearTimeout(entry.timer)
      if (frame.error) {
        entry.reject(Object.assign(new Error(frame.error), { code: frame.code || 'ERR_RPC' }))
      } else {
        entry.resolve(frame.type === 'reply' ? frame.result : frame)
      }
      return
    }
    if (frame.type === 'state') this.emit('state', frame)
    else if (frame.type === 'pty.output') this.emit('pty.output', frame)
    else if (frame.type === 'pty.exit') this.emit('pty.exit', frame)
    else if (frame.type === 'error') this.emit('error', new Error(frame.error))
  }

  _request(payload) {
    if (!this.socket || this.socket.destroyed) {
      return Promise.reject(Object.assign(new Error('not connected'), { code: 'ERR_DISCONNECTED' }))
    }
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(Object.assign(new Error('daemon request timed out'), { code: 'ERR_TIMEOUT' }))
      }, this.timeoutMs)
      timer.unref?.()
      this.pending.set(id, { resolve, reject, timer })
      this.socket.write(encodeFrame({ ...payload, id }))
    })
  }

  ping() { return this._request({ type: 'ping' }) }
  subscribe() { return this._request({ type: 'subscribe' }) }
  unsubscribe() { return this._request({ type: 'unsubscribe' }) }
  rpc(request, { token } = {}) { return this._request({ type: 'rpc', request, token }) }
  attach(sessionId, { cols, rows, focus = false } = {}) {
    return this._request({ type: 'attach', sessionId, cols, rows, focus })
  }
  detach(sessionId) { return this._request({ type: 'detach', sessionId }) }
  focus(sessionId) { return this._request({ type: 'focus', sessionId }) }
  resize(sessionId, cols, rows) { return this._request({ type: 'resize', sessionId, cols, rows }) }
  input(sessionId, data) {
    if (!this.socket || this.socket.destroyed) return
    this.socket.write(encodeFrame({ type: 'input', sessionId, data }))
  }
  shutdown() { return this._request({ type: 'shutdown' }) }

  async resync({ subscribe = true, reattach = [] } = {}) {
    // Reconnect is strictly read-only: restore state/snapshots and never replay dropped writes.
    if (!this.connected) await this.connect()
    const stateFrame = subscribe ? await this.subscribe() : null
    const snapshots = []
    for (const item of reattach) {
      if (!item?.sessionId) continue
      const snap = await this.attach(item.sessionId, {
        cols: item.cols,
        rows: item.rows,
        focus: !!item.focus
      })
      snapshots.push(snap)
    }
    return { welcome: this.welcome, stateFrame, snapshots }
  }

  disconnect() {
    if (this.socket && !this.socket.destroyed) this.socket.destroy()
  }
}

async function ensureDaemon(root, {
  pipe,
  extensionRoot = __dirname,
  entryPath = path.join(__dirname, 'daemon-entry.js'),
  nodeExec = process.versions.electron ? require('./launch').nodePath() : process.execPath,
  role = 'human',
  clientId,
  timeoutMs = 6000,
  env = process.env
} = {}) {
  const target = pipe || endpoint(root)
  const tryConnect = async () => {
    const client = new DaemonClient(target, { role, clientId })
    const welcome = await client.connect()
    return { client, welcome }
  }

  try {
    const existing = await tryConnect()
    return { ...existing, launched: false }
  } catch (error) {
    if (!['ENOENT', 'ECONNREFUSED'].includes(error?.code)) throw error
  }

  const args = [entryPath, '--root', root, '--pipe', target, '--extension-root', extensionRoot]
  const child = spawn(nodeExec, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env
  })
  child.unref()

  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 60))
    try {
      const connected = await tryConnect()
      return { ...connected, launched: true }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError || new Error('timed out waiting for Ekko daemon')
}

module.exports = { DaemonClient, ensureDaemon }
