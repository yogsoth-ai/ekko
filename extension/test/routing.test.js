'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { routePost } = require('../routing')

const owner = { id: 'human', name: 'Pthahnix', icon: '' }
const team = [
  { id: 'a', name: 'Noctelle', icon: 'copilot', state: 'idle' },
  { id: 'b', name: 'Lyra', icon: 'code', state: 'idle' },
  { id: 'c', name: 'Meridien', icon: 'terminal', state: 'busy' },
  { id: 'd', name: 'Vesper', icon: 'beaker', state: 'idle' },
]

test('notice or note records with zero wakeups even when four agents are online', () => {
  for (const kind of ['note', 'notice', 'progress']) {
    const decision = routePost({ sender: owner, body: 'status update', kind }, team, [])
    assert.deepEqual(decision.targets, [])
    assert.equal(decision.wakeTier, 'passive')
    assert.equal(decision.reason, 'record_only')
    assert.equal(decision.visibility, 'public')
  }
})

test('public question wakes only the claimed topic owner, or coordinator fallback when unclaimed', () => {
  const claims = [{ taskKey: 'export', topic: 'export', ownerId: 'c', state: 'active' }]
  const owned = routePost({ sender: owner, body: 'export format?', kind: 'question', topic: 'export' }, team, claims)
  assert.deepEqual(owned.targets.map(t => t.name), ['Meridien'])
  assert.equal(owned.reason, 'topic_owner')
  assert.equal(owned.wakeTier, 'soft')

  const fallback = routePost(
    { sender: owner, body: 'new topic?', kind: 'question', topic: 'icons' },
    team,
    claims,
    { coordinatorId: 'a' }
  )
  assert.deepEqual(fallback.targets.map(t => t.name), ['Noctelle'])
  assert.equal(fallback.reason, 'coordinator_fallback')
})

test('exact duplicate reusable question triggers zero new wakeups and cites original id', () => {
  const decision = routePost(
    { sender: owner, body: 'export format?', kind: 'question', topic: 'export', reusable: { id: 42 } },
    team,
    []
  )
  assert.deepEqual(decision.targets, [])
  assert.equal(decision.wakeTier, 'passive')
  assert.equal(decision.reason, 'reused')
  assert.equal(decision.reference, 42)
})

test('explicit mentions wake exactly named peers and explicit all wakes entire eligible team', () => {
  const review = routePost({ sender: owner, body: '@Lyra @Vega', kind: 'question' }, [
    ...team,
    { id: 'e', name: 'Vega', icon: 'star-full', state: 'idle' },
  ], [])
  assert.deepEqual(review.targets.map(t => t.name), ['Lyra', 'Vega'])
  assert.equal(review.reason, 'explicit_mention')

  const allHands = routePost({ sender: owner, body: 'stop all runs', kind: 'all' }, team, [])
  assert.equal(allHands.targets.length, 4)
  assert.equal(allHands.reason, 'explicit_all')
  assert.equal(allHands.wakeTier, 'urgent')
})

test('zero online members allows human self-notes but still rejects unknown mentions', () => {
  const note = routePost({ sender: owner, body: 'idea for next iteration' }, [], [])
  assert.deepEqual(note.targets, [])
  assert.equal(note.reason, 'no_online_members')
  assert.equal(note.wakeTier, 'passive')

  assert.throws(() => routePost({ sender: owner, body: '@Ghost check this' }, [], []), /unknown recipient/)
  assert.throws(() => routePost({ sender: team[0], body: 'hello' }, [team[0]], []), /没有其他在线成员/)
})

test('closing and blocked owners are skipped cleanly when routing public questions', () => {
  const degraded = [
    { id: 'a', name: 'Noctelle', icon: 'copilot', state: 'blocked' },
    { id: 'b', name: 'Lyra', icon: 'code', state: 'closing' },
    { id: 'c', name: 'Meridien', icon: 'terminal', state: 'idle' },
  ]
  const claims = [{ taskKey: 'export', topic: 'export', ownerId: 'a', state: 'active' }]
  const decision = routePost(
    { sender: owner, body: 'export status?', kind: 'question', topic: 'export' },
    degraded,
    claims,
    { coordinatorId: 'a' }
  )
  assert.deepEqual(decision.targets.map(t => t.name), ['Meridien'])
  assert.equal(decision.reason, 'single_available')
})

test('SoftQueue avoids Esc on busy peer and delivers at turn boundary', () => {
  const { Driver } = require('../driver')
  const { SoftQueue } = require('../routing')
  const writes = []
  const receipts = []
  const queue = new SoftQueue()
  const driver = new Driver('codex', (data, ack) => { writes.push(data); ack?.() }, () => queue.sync('m', driver))
  driver.screen('busy')

  queue.deliver('m', driver, 'PEER Noctelle', 'plan v1', (s, r) => receipts.push([1, s, r]), 'soft')
  queue.deliver('m', driver, 'PEER Lyra', 'plan v2', (s, r) => receipts.push([2, s, r]), 'soft')

  assert.equal(writes.filter(w => w === '\x1b').length, 0)
  assert.equal(writes.length, 0)
  assert.equal(queue.size('m'), 2)
  assert.deepEqual(receipts, [
    [1, 'queued', '等待当前回合结束'],
    [2, 'queued', '等待当前回合结束'],
  ])

  // Returning to idle flushes first message with zero Esc
  driver.screen('idle')
  assert.equal(writes.filter(w => w === '\x1b').length, 0)
  assert.equal(writes.length, 1)
  assert.match(writes[0], /plan v1/)
  assert.equal(queue.size('m'), 1)

  driver.screen('busy')
  driver.screen('idle')
  assert.equal(writes.length, 2)
  assert.match(writes[1], /plan v2/)
  assert.equal(queue.size('m'), 0)
})

test('SoftQueue fails queued messages on manual takeover without replaying on release', () => {
  const { Driver } = require('../driver')
  const { SoftQueue } = require('../routing')
  const writes = []
  const receipts = []
  const queue = new SoftQueue()
  const driver = new Driver('codex', (data, ack) => { writes.push(data); ack?.() }, () => queue.sync('m', driver))
  driver.screen('busy')

  queue.deliver('m', driver, 'PEER Reed', 'follow up', (s, r) => receipts.push([s, r]), 'soft')
  driver.input('human draft')
  assert.equal(queue.size('m'), 0)
  assert.deepEqual(receipts.at(-1), ['failed', '手动接管'])

  driver.release()
  driver.screen('idle')
  assert.deepEqual(writes, ['human draft'])
})
