'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { Room } = require('../room')
const { Driver } = require('../driver')

function channel(t) {
  const root = mkdtempSync(join(tmpdir(), 'ekko-delivery-'))
  t.after(() => {
    room.dispose()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  mkdirSync(join(root, 'channel'))
  writeFileSync(join(root, 'channel', 'ekko.db'), '')
  const room = new Room(root, (agent, env, changed, exit) => {
    const writes = []
    const driver = new Driver(agent.cli, (data, done) => {
      writes.push(data)
      done?.()
    }, changed)
    driver.screen('idle')
    return { driver, writes, exit, close: () => driver.end(), dispose: () => driver.end() }
  })
  function spawn(name) {
    const { id } = room.dispatch('human', { type: 'new', cli: 'codex', name })
    return { id, ...room.member(id).peer }
  }
  const say = body => room.dispatch('human', { type: 'say', body })
  return { room, spawn, say }
}

test('one mixed delivery preserves individual receipts and never retries a rejected target', t => {
  const { room, spawn, say } = channel(t)
  const ready = spawn('Ready')
  const blocked = spawn('Blocked')
  const manual = spawn('Manual')
  const observer = spawn('Observer')
  blocked.driver.screen('blocked')
  manual.driver.input('draft')
  const { id, targets } = say('@Blocked @Ready @Manual @Ready review')
  assert.deepEqual(targets, ['Blocked', 'Ready', 'Manual'])
  ready.driver.screen('busy')
  ready.driver.screen('idle')
  blocked.driver.screen('idle')
  room.dispatch('human', { type: 'release', id: manual.id })
  manual.driver.screen('idle')
  const log = actor => room.dispatch(actor, { type: 'history' }).messages
  const [message] = log('human')
  assert.equal(message.id, id)
  assert.deepEqual(message.deliveries.map(d => [d.name, d.status]), [
    ['Blocked', 'failed'], ['Ready', 'working'], ['Manual', 'failed'],
  ])
  assert.ok(message.deliveries[0].reason)
  assert.match(message.deliveries[2].reason, /手动接管/)
  assert.deepEqual(log(ready.id), [message])
  assert.deepEqual(log(observer.id), [])
  assert.deepEqual(blocked.writes, [])
  assert.deepEqual(manual.writes, ['draft'])
  assert.equal(ready.writes.length, 1)
  assert.deepEqual(observer.writes, [])
})

test('a closing peer cannot receive or redirect an explicit mention while its process lingers', t => {
  const { room, spawn, say } = channel(t)
  const leaving = spawn('Leaving')
  const active = spawn('Active')
  room.dispatch('human', { type: 'close', id: leaving.id })
  assert.equal(leaving.driver.state, 'closing')
  assert.throws(() => say('@Active @Leaving review'), /recipient/)
  assert.deepEqual(room.state().messages, [])
  assert.deepEqual(active.writes, [])
  assert.deepEqual(say('@Active review').targets, ['Active'])
  assert.deepEqual(leaving.writes, [])
  leaving.exit()
  const replacement = spawn('Leaving')
  assert.notEqual(replacement.id, leaving.id)
  assert.deepEqual(replacement.writes, [])
  assert.deepEqual(room.dispatch(replacement.id, { type: 'history' }).messages, [])
})

test('a repeated group mention never falls back to broadcast after a target begins closing', t => {
  const { room, spawn, say } = channel(t)
  const owner = spawn('Owner')
  const reviewer = spawn('Reviewer')
  const observer = spawn('Observer')
  const body = '@Owner @Reviewer verify export'
  say(body)
  owner.driver.screen('busy')
  reviewer.driver.screen('busy')
  const before = room.state().messages
  const writes = owner.writes.slice()
  assert.equal(writes.length, 1)
  room.dispatch('human', { type: 'close', id: reviewer.id })
  assert.throws(() => say(body), /recipient/)
  assert.deepEqual(room.state().messages, before)
  assert.deepEqual(owner.writes, writes)
  assert.deepEqual(observer.writes, [])
})
