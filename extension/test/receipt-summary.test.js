'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { summarize } = require('../receipt-summary')
test('counts mixed outcomes without turning a started turn into a completed task', () => {
  const report = summarize([
    { id: 31, body: 'not exported', deliveries: [
      { name: 'owner', status: 'delivered' },
      { name: 'reviewer', status: 'failed', reason: 'not ready' }
    ] },
    { id: 32, deliveries: [{ status: 'working' }, { status: 'submitted' }] },
    { id: 33, deliveries: [{ name: 'busy', status: 'skipped', reason: '忙碌，已跳过' }] }
  ])
  assert.deepEqual(report, {
    counts: { messages: 3, targets: 5, started: 1, delivered: 1, failed: 1, skipped: 1, other: 1 },
    failures: [{ id: 31, name: 'reviewer', reason: 'not ready' }]
  })
})
test('an empty view has no work and no recipients', () => {
  assert.equal(summarize([]).counts.targets, 0)
  assert.deepEqual(summarize([]).failures, [])
})
