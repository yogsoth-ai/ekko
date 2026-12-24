'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {createLease} = require('../transport/lease')

test('only real input revokes queued writes and handback requires a fresh idle binding', () => {
  const lease = createLease(12)
  for (const kind of ['telemetry','resize','terminal-response','output']) lease.observe(kind)
  lease.check(12)
  lease.observe('input')
  assert.equal(lease.owner,'human')
  assert.equal(lease.generation,13)
  assert.throws(()=>lease.check(12))
  assert.throws(()=>lease.check(13))
  const ready = {state:'idle',writerReleased:true,approval:false}
  for (const patch of [{approval:true},{state:'busy'},{writerReleased:false}]) {
    assert.throws(()=>lease.handback(13,{...ready,...patch}))
  }
  lease.observe('input')
  assert.throws(()=>lease.handback(13,ready))
  lease.handback(14,ready)
  assert.throws(()=>lease.check(12))
  assert.throws(()=>lease.check(14))
  lease.check(15)
  lease.revoke()
  assert.throws(()=>lease.check(15))
  assert.throws(()=>lease.handback(16,ready))
  assert.throws(()=>createLease(-1))
})
