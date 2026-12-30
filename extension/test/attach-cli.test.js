'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { randomUUID } = require('node:crypto')
const { startDaemon } = require('../daemon')
const { run } = require('../../skills/ekko-chat/scripts/ekko-attach.cjs')

function initProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-attach-'))
  fs.mkdirSync(path.join(dir, 'channel'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'channel', 'ekko.db'), '')
  return dir
}

function fakePeer(agent, _identity, _changed, remove) {
  const session = new EventEmitter()
  session.pid = 51515
  session.done = false
  session.inputs = []
  session.buffer = 'hello-from-resident-pty\r\n'
  session.snapshot = () => session.buffer
  session.resize = () => {}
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
  return {
    session,
    driver: { state: 'idle', deliver(_s, _b, n) { n('working') }, release() {} },
    view: { tab: null, show() {}, restore() {}, rename() {} },
    detail: '',
    show() {},
    rename() {},
    close: () => session.close(),
    dispose: () => session.dispose()
  }
}

test('ekko-attach lists sessions, reads snapshots, forwards input, and detaches on Ctrl+] without killing PTY', async () => {
  const root = initProject()
  const pipe = process.platform === 'win32'
    ? '\\\\.\\pipe\\ekko-attach-' + randomUUID()
    : path.join(root, 'attach.sock')
  let createdPeer
  const daemon = await startDaemon({
    root,
    pipe,
    startPeer(...args) {
      createdPeer = fakePeer(...args)
      return createdPeer
    }
  })

  try {
    daemon.room.dispatch('human', { type: 'new', cli: 'codex', name: 'NaviAgent' })

    let listed = ''
    const listOut = new PassThrough()
    listOut.on('data', d => { listed += String(d) })
    await run(['--pipe', pipe, '--list', '--json'], { stdin: new PassThrough(), stdout: listOut, stderr: new PassThrough() })
    const parsed = JSON.parse(listed)
    assert.equal(parsed.members.length, 1)
    assert.equal(parsed.members[0].name, 'NaviAgent')

    let snapOutText = ''
    const snapOut = new PassThrough()
    snapOut.on('data', d => { snapOutText += String(d) })
    await run(['--pipe', pipe, 'NaviAgent', '--snapshot-only'], { stdin: new PassThrough(), stdout: snapOut, stderr: new PassThrough() })
    assert.equal(snapOutText, 'hello-from-resident-pty\r\n')

    // Interactive attach: send keystrokes, then Ctrl+] (\x1d) to detach without stopping the PTY.
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    let live = ''
    stdout.on('data', d => { live += String(d) })
    const sessionDone = run(['--pipe', pipe, '@NaviAgent', '--cols', '100', '--rows', '30'], { stdin, stdout, stderr: new PassThrough() })
    await new Promise(r => setTimeout(r, 60))
    stdin.write('status check\r')
    await new Promise(r => setTimeout(r, 40))
    stdin.write('\x1d')
    await sessionDone

    assert.match(live, /hello-from-resident-pty/)
    assert.match(live, /status check/)
    assert.equal(createdPeer.session.done, false)
    assert.equal(daemon.room.agents.size, 1)
  } finally {
    await daemon.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
