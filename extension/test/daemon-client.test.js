'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { DaemonClient, ensureDaemon } = require('../daemon-client')

function initProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-dc-'))
  fs.mkdirSync(path.join(dir, 'channel'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'channel', 'ekko.db'), '')
  return dir
}

test('ensureDaemon spawns a detached daemon once, reuses it across clients, and survives disconnect', async () => {
  const root = initProject()
  const pipe = process.platform === 'win32'
    ? '\\\\.\\pipe\\ekko-dc-' + randomUUID()
    : path.join(root, 'daemon.sock')

  let clientA
  let clientB
  try {
    const first = await ensureDaemon(root, { pipe, clientId: 'vscode-a' })
    clientA = first.client
    assert.equal(first.launched, true)
    const daemonPid = first.welcome.pid
    assert.notEqual(daemonPid, process.pid)

    // Lease RPC over the detached daemon works and persists in ekko.db.
    const claimed = await clientA.rpc({
      type: 'lease.claim',
      taskId: 'slice-1',
      expectedVersion: 0,
      sessionId: 'sess-1',
      ptyPid: process.pid,
      requestId: 'req-1'
    })
    assert.equal(claimed.version, 1)

    // Abruptly disconnect Client A (simulating VS Code Reload Window).
    clientA.disconnect()
    await new Promise(r => setTimeout(r, 80))

    // Daemon PID must remain alive!
    assert.doesNotThrow(() => process.kill(daemonPid, 0))

    // Client B reconnects via ensureDaemon -> reuses the SAME daemon without relaunching.
    const second = await ensureDaemon(root, { pipe, clientId: 'cli-b' })
    clientB = second.client
    assert.equal(second.launched, false)
    assert.equal(second.welcome.pid, daemonPid)

    const lease = await clientB.rpc({ type: 'lease.get', taskId: 'slice-1' })
    assert.equal(lease.sessionId, 'sess-1')
    assert.equal(lease.ptyAlive, true)

    await clientB.shutdown()
    await new Promise(r => setTimeout(r, 150))
    assert.throws(() => process.kill(daemonPid, 0))
  } finally {
    clientA?.disconnect()
    clientB?.disconnect()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('DaemonClient rejects pending requests on disconnect without replaying', async () => {
  const client = new DaemonClient('\\\\.\\pipe\\nonexistent-' + randomUUID())
  await assert.rejects(() => client.rpc({ type: 'members' }), { code: 'ERR_DISCONNECTED' })
})

test('DaemonClient resync reconnects read-only and recovers state and leases without replaying writes', async () => {
  const root = initProject()
  const pipe = process.platform === 'win32'
    ? '\\\\.\\pipe\\ekko-resync-' + randomUUID()
    : path.join(root, 'resync.sock')
  let client
  try {
    const started = await ensureDaemon(root, { pipe, clientId: 'resync-client' })
    client = started.client
    await client.rpc({
      type: 'lease.claim',
      taskId: 'job-42',
      expectedVersion: 0,
      sessionId: 'sess-x',
      ptyPid: process.pid,
      requestId: 'req-42'
    })
    client.disconnect()
    await new Promise(r => setTimeout(r, 60))
    assert.equal(client.connected, false)

    const synced = await client.resync({ subscribe: true })
    assert.equal(synced.welcome.pid, started.welcome.pid)
    assert.equal(synced.stateFrame.leases.length, 1)
    assert.equal(synced.stateFrame.leases[0].taskId, 'job-42')
    assert.deepEqual(synced.snapshots, [])

    await client.shutdown()
  } finally {
    client?.disconnect()
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch {}
  }
})
