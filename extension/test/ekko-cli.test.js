'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Room } = require('../room')
const { Driver } = require('../driver')
const { listen } = require('../bridge')
const { run, parseSay } = require('../../skills/ekko-chat/scripts/ekko.cjs')

test('parseSay handles routing flags without misparsing body text', () => {
  assert.deepEqual(parseSay(['@Reed', '--flag', 'in', 'body']), {
    type: 'say', body: '@Reed --flag in body',
  })
  assert.deepEqual(parseSay(['--note', '--topic', 'export', 'checkpoint', 'saved']), {
    type: 'say', kind: 'note', visibility: 'public', topic: 'export', body: 'checkpoint saved',
  })
  assert.deepEqual(parseSay(['--question', '--topic', 'export', '--version', 'v1', '--request', 'r1', 'status?']), {
    type: 'say', kind: 'question', visibility: 'public', topic: 'export', version: 'v1', requestId: 'r1', body: 'status?',
  })
})

test('ekko CLI round-trips claims, inspect, reconcile and scoped routing over named pipe', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-cli-'))
  fs.mkdirSync(path.join(root, 'channel'))
  fs.writeFileSync(path.join(root, 'channel', 'ekko.db'), '')
  const peers = []
  const room = new Room(root, (a, env, changed, exit) => {
    const writes = []
    const driver = new Driver(a.cli, (data, done) => { writes.push(data); done?.() }, changed)
    driver.screen('idle')
    const peer = { driver, writes, env, exit, rename() {}, show() {}, close() { driver.end(); exit() }, dispose() { driver.end() } }
    peers.push(peer)
    return peer
  })
  const server = await listen(room)
  t.after(() => {
    server.close()
    room.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  })

  const a = room.dispatch('human', { type: 'new', cli: 'codex', name: 'Meridien' })
  room.dispatch('human', { type: 'new', cli: 'claude', name: 'Lyra' })
  const envM = { ...peers[0].env, EKKO_PIPE: server.pipe }
  const envL = { ...peers[1].env, EKKO_PIPE: server.pipe }

  // Only the receiving CLI can confirm a human message in its own terminal.
  const driver = peers[0].driver
  driver.input('review')
  driver.screen('blocked', '› review')
  assert.deepEqual(await run(['confirm-turn'], envM), { confirmed: false })
  driver.input('\r')
  assert.deepEqual(await run(['confirm-turn'], envL), { confirmed: false })
  await assert.rejects(run(['confirm-turn', a.id], envL))
  assert.throws(() => room.dispatch('human', { type: 'confirm-turn' }))
  assert.equal(driver.state, 'input_guard')
  assert.deepEqual(await run(['confirm-turn'], envM), { confirmed: true })
  assert.equal(driver.state, 'manual')
  await assert.rejects(run(['close', 'Meridien'], envL), /接管/)
  room.dispatch('human', { type: 'release', id: a.id })
  driver.screen('idle')

  // Claim via CLI
  const { claim } = await run(['claim', 'export-v1', '--topic', 'export', '--pid', '7777', '--out', 'out/e.json', '--request', 'c1'], envM)
  assert.equal(claim.ownerName, 'Meridien')
  assert.equal(claim.epoch, 1)

  // Public notice triggers 0 wakeups and is readable by Lyra
  const notice = await run(['say', '--notice', '--topic', 'export', 'started export'], envM)
  assert.deepEqual(notice.targets, [])
  assert.equal(peers[1].writes.length, 0)
  const histL = await run(['history'], envL)
  assert.equal(histL.messages.some(m => m.id === notice.id), true)

  // Close Meridien -> claim becomes suspect -> Lyra inspects, reconciles dead job, completes
  room.dispatch('human', { type: 'close', id: a.id })
  const { claim: locked } = await run(['inspect', String(claim.claimId)], envL)
  assert.equal(locked.state, 'inspecting')
  const rec = await run(['reconcile', String(claim.claimId), '--job-state', 'dead', '--session-exited', '--takeover'], envL)
  assert.equal(rec.decision, 'taken_over')
  assert.equal(rec.claim.epoch, 2)
  const done = await run(['complete', String(claim.claimId), '--epoch', '2', '--summary', 'finished'], envL)
  assert.equal(done.claim.state, 'done')
})

test('ekko CLI close --all closes unprotected peers and skips manual terminals', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-cli-closeall-'))
  fs.mkdirSync(path.join(root, 'channel'))
  fs.writeFileSync(path.join(root, 'channel', 'ekko.db'), '')
  const peers = []
  const room = new Room(root, (a, env, changed, exit) => {
    const writes = []
    const driver = new Driver(a.cli, (data, done) => { writes.push(data); done?.() }, changed)
    driver.screen('idle')
    const peer = { driver, writes, env, exit, rename() {}, show() {}, close() { driver.end(); exit() }, dispose() { driver.end() } }
    peers.push(peer)
    return peer
  })
  const server = await listen(room)
  t.after(() => {
    server.close()
    room.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  })

  room.dispatch('human', { type: 'new', cli: 'codex', name: 'Lead' })
  room.dispatch('human', { type: 'new', cli: 'claude', name: 'Guarded' })
  room.dispatch('human', { type: 'new', cli: 'gemini', name: 'IdlePeer' })
  peers[1].driver.input('human draft')
  const envLead = { ...peers[0].env, EKKO_PIPE: server.pipe }

  await assert.rejects(() => run(['close', '--all', 'Guarded'], envLead), /no extra arguments/)
  const result = await run(['close', '--all'], envLead)
  assert.equal(result.ok, true)
  assert.deepEqual(result.closed.map(x => x.name), ['IdlePeer', 'Lead'])
  assert.deepEqual(result.skipped.map(x => x.name), ['Guarded'])
  assert.deepEqual(room.members().map(m => m.name), ['Guarded'])
})
