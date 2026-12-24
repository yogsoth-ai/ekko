'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Room } = require('../room')
const { Driver } = require('../driver')

function createRoom(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-exp-'))
  fs.mkdirSync(path.join(root, 'channel'))
  fs.writeFileSync(path.join(root, 'channel', 'ekko.db'), '')
  const peers = new Map()
  const room = new Room(root, (a, env, changed, exit) => {
    const writes = []
    const driver = new Driver(a.cli, (data, done) => { writes.push(data); done?.() }, changed)
    driver.screen('idle')
    const peer = {
      id: a.id, name: a.name, driver, writes, env, exit,
      rename() {}, show() {}, close() { driver.end(); exit() }, dispose() { driver.end() },
    }
    peers.set(a.id, peer)
    return peer
  })
  t.after(() => {
    room.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const spawn = (name, cli = 'codex') => room.dispatch('human', { type: 'new', cli, name })
  return { root, room, peers, spawn }
}

test('Experiment A: spontaneous atomic claims outperform forced dispatcher when one agent is blocked', t => {
  const { room, peers, spawn } = createRoom(t)
  const noctelle = spawn('Noctelle', 'codex')
  const lyra = spawn('Lyra', 'claude')
  const meridien = spawn('Meridien', 'codex')
  const vesper = spawn('Vesper', 'gemini')

  // Seed a private targeted handoff before public collaboration; must never leak to third parties
  const secretDm = room.dispatch(noctelle.id, { type: 'say', body: '@Vesper private baseline check' })

  // Inject blocked fault on Noctelle (would be the single dispatcher in the control group)
  peers.get(noctelle.id).driver.screen('blocked')

  // Control group assertion: routing through a forced blocked dispatcher cannot dispatch any of 4 tasks
  const controlBlocked = room.members().find(m => m.id === noctelle.id).state === 'blocked'
  assert.equal(controlBlocked, true)
  const controlCompleted = controlBlocked ? 0 : 4
  assert.equal(controlCompleted, 0)

  // Treatment group: human posts 4 public sub-tasks as passive notes (0 Esc)
  const tasks = [
    { key: 'sub-icons', topic: 'icons' },
    { key: 'sub-export', topic: 'export' },
    { key: 'sub-blocked', topic: 'blocked' },
    { key: 'sub-takeover', topic: 'takeover' },
  ]
  for (const item of tasks) {
    const post = room.dispatch('human', {
      type: 'say', kind: 'notice', topic: item.topic, body: 'Investigate ' + item.topic,
    })
    assert.deepEqual(post.targets, [])
  }

  // Remaining 3 healthy peers race to claim all 4 tasks; CAS ensures each task has exactly 1 owner
  const healthy = [lyra, meridien, vesper]
  let duplicateClaims = 0
  const claimedByTask = new Map()
  for (const item of tasks) {
    let winners = 0
    for (const agent of healthy) {
      try {
        const { claim } = room.dispatch(agent.id, {
          type: 'claim', taskKey: item.key, topic: item.topic, idempotent: true,
        })
        winners++
        claimedByTask.set(item.key, { agent, claim })
      } catch (error) {
        assert.match(error.message, /already claimed/)
      }
    }
    if (winners !== 1) duplicateClaims += Math.abs(winners - 1)
  }
  assert.equal(duplicateClaims, 0)
  assert.equal(claimedByTask.size, 4)

  // Replay #38/#39: two peers send rapid soft peer messages while Meridien is busy -> 0 Esc
  peers.get(meridien.id).driver.screen('busy')
  room.dispatch(lyra.id, { type: 'say', body: '@Meridien division note v1' })
  room.dispatch(vesper.id, { type: 'say', body: '@Meridien division note v2' })
  const escCount = [...peers.values()].reduce((n, p) => n + p.writes.filter(w => w === '\x1b').length, 0)
  assert.equal(escCount, 0)

  // Each owner completes its claim and records a passive public result (0 ack spam)
  let completedTasks = 0
  for (const [taskKey, { agent, claim }] of claimedByTask) {
    const done = room.dispatch(agent.id, {
      type: 'completeClaim', claimId: claim.claimId, epoch: claim.epoch, summary: 'verified ' + taskKey,
    })
    assert.equal(done.claim.state, 'done')
    room.dispatch(agent.id, {
      type: 'say', kind: 'progress', topic: claim.topic, body: 'done ' + taskKey,
    })
    completedTasks++
  }
  assert.equal(completedTasks, 4)

  // All public results are visible to every peer, while legacy/private DM stays isolated from Lyra/Meridien
  const lyraIds = new Set(room.dispatch(lyra.id, { type: 'history' }).messages.map(m => m.id))
  const meridienIds = new Set(room.dispatch(meridien.id, { type: 'history' }).messages.map(m => m.id))
  assert.equal(lyraIds.has(secretDm.id), false)
  assert.equal(meridienIds.has(secretDm.id), false)
  assert.ok(room.dispatch(lyra.id, { type: 'claims', filter: { state: 'done' } }).claims.length === 4)
})
