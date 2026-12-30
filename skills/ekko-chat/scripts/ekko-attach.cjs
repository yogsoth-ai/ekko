#!/usr/bin/env node
'use strict'

const net = require('node:net')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

function resolveEndpoint(root, explicitPipe) {
  if (explicitPipe) return explicitPipe
  const dir = fs.realpathSync.native(root || process.cwd())
  const key = createHash('sha256')
    .update(process.platform === 'win32' ? dir.toLowerCase() : dir)
    .digest('hex')
  if (process.platform === 'win32') return '\\\\.\\pipe\\ekko-' + key
  const full = path.posix.join(os.tmpdir(), 'ekko-' + key + '.sock')
  if (Buffer.byteLength(full, 'utf8') <= 100) return full
  return path.posix.join('/tmp', 'ekko-' + key.slice(0, 24) + '.sock')
}

function parseCliArgs(argv) {
  const opts = { list: false, focus: false, snapshotOnly: false, json: false, target: '' }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--root' && argv[i + 1]) opts.root = argv[++i]
    else if (arg === '--pipe' && argv[i + 1]) opts.pipe = argv[++i]
    else if (arg === '--cols' && argv[i + 1]) opts.cols = Number(argv[++i])
    else if (arg === '--rows' && argv[i + 1]) opts.rows = Number(argv[++i])
    else if (arg === '--list') opts.list = true
    else if (arg === '--focus') opts.focus = true
    else if (arg === '--snapshot-only') opts.snapshotOnly = true
    else if (arg === '--json') opts.json = true
    else if (!arg.startsWith('-') && !opts.target) opts.target = arg
    else throw new Error('Unknown argument: ' + arg)
  }
  return opts
}

function connectDaemon(pipe, clientId = 'cli-' + randomUUID().slice(0, 8)) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(pipe)
    let buffer = ''
    let nextId = 0
    const pending = new Map()
    const listeners = { output: [], exit: [], close: [] }

    function failEarly(err) {
      socket.destroy()
      reject(err)
    }

    function send(obj) {
      socket.write(JSON.stringify(obj) + '\n')
    }

    function call(payload) {
      const id = ++nextId
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          rej(new Error('No response from Ekko daemon'))
        }, 8000)
        timer.unref?.()
        pending.set(id, { res, rej, timer })
        send({ ...payload, id })
      })
    }

    socket.setEncoding('utf8')
    socket.once('error', failEarly)
    socket.on('close', () => {
      for (const p of pending.values()) {
        clearTimeout(p.timer)
        p.rej(new Error('Disconnected from Ekko daemon'))
      }
      pending.clear()
      for (const fn of listeners.close) fn()
    })
    socket.on('data', chunk => {
      buffer += chunk
      let idx
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '')
        buffer = buffer.slice(idx + 1)
        if (!line) continue
        const frame = JSON.parse(line)
        if (frame.id !== undefined && pending.has(frame.id)) {
          const entry = pending.get(frame.id)
          pending.delete(frame.id)
          clearTimeout(entry.timer)
          if (frame.error) entry.rej(new Error(frame.error))
          else entry.res(frame.type === 'reply' ? frame.result : frame)
          continue
        }
        if (frame.type === 'pty.output') for (const fn of listeners.output) fn(frame)
        if (frame.type === 'pty.exit') for (const fn of listeners.exit) fn(frame)
      }
    })
    socket.once('connect', () => {
      socket.off('error', failEarly)
      call({ type: 'hello', clientId, role: 'human' })
        .then(welcome => resolve({
          welcome,
          call,
          send,
          onOutput: fn => listeners.output.push(fn),
          onExit: fn => listeners.exit.push(fn),
          onClose: fn => listeners.close.push(fn),
          disconnect: () => socket.destroy()
        }))
        .catch(failEarly)
    })
  })
}

async function run(argv, io = { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr }) {
  const opts = parseCliArgs(argv)
  const pipe = resolveEndpoint(opts.root || process.env.EKKO_ROOT, opts.pipe || process.env.EKKO_PIPE)
  const conn = await connectDaemon(pipe)

  try {
    const { members } = await conn.call({ type: 'rpc', request: { type: 'members' } })
    if (opts.list) {
      const payload = { pid: conn.welcome.pid, pipe, members }
      if (opts.json) {
        io.stdout.write(JSON.stringify(payload) + '\n')
      } else {
        for (const m of members) {
          io.stdout.write(`${m.name}\t${m.cli}\t${m.state}\t${m.id}\n`)
        }
      }
      conn.disconnect()
      return payload
    }

    if (!opts.target) throw new Error('Specify a session name or --list')
    const wanted = opts.target.replace(/^@/, '')
    const member = members.find(m => m.name === wanted || m.id === wanted)
    if (!member) throw new Error('Unknown resident session: ' + opts.target)

    const cols = Number.isInteger(opts.cols) ? opts.cols : (io.stdout.columns || 110)
    const rows = Number.isInteger(opts.rows) ? opts.rows : (io.stdout.rows || 32)
    const snap = await conn.call({
      type: 'attach',
      sessionId: member.id,
      cols,
      rows,
      focus: opts.focus
    })

    if (opts.snapshotOnly) {
      if (opts.json) io.stdout.write(JSON.stringify(snap) + '\n')
      else io.stdout.write(snap.snapshot || '')
      await conn.call({ type: 'detach', sessionId: member.id }).catch(() => {})
      conn.disconnect()
      return snap
    }

    if (snap.snapshot) io.stdout.write(snap.snapshot)
    conn.onOutput(frame => {
      if (frame.sessionId === member.id) io.stdout.write(frame.data)
    })

    await new Promise(resolve => {
      let finished = false
      const done = async () => {
        if (finished) return
        finished = true
        io.stdin.off('data', onInput)
        io.stdout.off?.('resize', onResize)
        if (io.stdin.isTTY) {
          try { io.stdin.setRawMode(false) } catch {}
        }
        io.stdin.pause?.()
        await conn.call({ type: 'detach', sessionId: member.id }).catch(() => {})
        conn.disconnect()
        resolve()
      }
      const onInput = chunk => {
        const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
        // Ctrl+] (\x1d) detaches cleanly without killing the resident PTY.
        if (text.includes('\x1d')) return done()
        conn.send({ type: 'input', sessionId: member.id, data: text })
      }
      const onResize = () => {
        if (io.stdout.columns && io.stdout.rows) {
          conn.send({ type: 'resize', sessionId: member.id, cols: io.stdout.columns, rows: io.stdout.rows })
        }
      }
      conn.onExit(frame => { if (frame.sessionId === member.id) done() })
      conn.onClose(done)
      if (io.stdin.isTTY) {
        try { io.stdin.setRawMode(true) } catch {}
      }
      io.stdin.resume?.()
      io.stdin.on('data', onInput)
      io.stdout.on?.('resize', onResize)
    })
    return snap
  } catch (error) {
    conn.disconnect()
    throw error
  }
}

if (require.main === module) {
  run(process.argv.slice(2)).catch(error => {
    console.error('ekko-attach:', error.message)
    process.exitCode = 1
  })
}

module.exports = { run, parseCliArgs, resolveEndpoint }
