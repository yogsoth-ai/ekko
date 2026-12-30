// Run with node --test extension/test/broadcast-routing.cjs on the routing candidate.
'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { channel } = require('./delivery-channel.cjs')

test('an identical public question in flight wakes one member only once', t => {
  const { room, spawn, say } = channel(t)
  const clients = ['A', 'B', 'C', 'D'].map(spawn)
  const body = 'Who owns the export?'
  const first = say(body)
  const started = clients.filter(client => client.writes.length)
  for (const client of started) client.driver.screen('busy')
  const before = clients.map(client => client.writes.slice())
  say(body)
  const extra = clients.flatMap((client, index) => client.writes.slice(before[index].length))
  assert.deepEqual({
    recipients: first.targets.length,
    writes: before.flat().length,
    extra,
  }, { recipients: 1, writes: 1, extra: [] })
  assert.equal(room.state().messages[0].body, body)
  assert.equal(room.state().messages[0].deliveries[0].status, 'working')
})
