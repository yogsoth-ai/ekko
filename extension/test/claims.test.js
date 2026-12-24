'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { History } = require('../history')
const { Claims } = require('../claims')

const vale = { id: 'vale-1', name: 'Vale' }
const reed = { id: 'reed-1', name: 'Reed' }

function openProject(t) {
  const root = mkdtempSync(join(tmpdir(), 'ekko-claims-'))
  mkdirSync(join(root, 'channel'))
  writeFileSync(join(root, 'channel', 'ekko.db'), '')
  const history = new History(root)
  const claims = new Claims(history.db)
  t.after(() => {
    history.close()
    rmSync(root, { recursive: true, force: true })
  })
  return { root, history, claims }
}

test('first writer wins atomic CAS claim and second peer is rejected', t => {
  const { claims } = openProject(t)
  const first = claims.claim(vale, 'export-channel', {
    topic: 'export',
    pid: 4242,
    outPath: 'out/export.json',
    idempotent: false,
  })
  assert.equal(first.version, 1)
  assert.equal(first.epoch, 1)
  assert.equal(first.ownerId, vale.id)
  assert.equal(first.state, 'active')
  assert.equal(first.pid, 4242)
  assert.equal(first.outPath, 'out/export.json')
  assert.equal(first.idempotent, false)
  assert.throws(() => claims.claim(reed, 'export-channel'), /already claimed/)
  assert.throws(() => claims.claim(reed, 'new-task', { expectedVersion: 2 }), /version mismatch/)
})

test('claims persist across database reopen and stay isolated per project', t => {
  const first = openProject(t)
  const second = openProject(t)
  const c1 = first.claims.claim(vale, 'task-T', { topic: 'routing' })
  const c2 = second.claims.claim(reed, 'task-T', { topic: 'routing' })
  assert.equal(c1.ownerName, 'Vale')
  assert.equal(c2.ownerName, 'Reed')
  assert.notEqual(c1.attemptId, c2.attemptId)

  const reopened = new History(first.root)
  try {
    const reopenedClaims = new Claims(reopened.db)
    const stored = reopenedClaims.get('task-T')
    assert.equal(stored.claimId, c1.claimId)
    assert.equal(stored.ownerId, vale.id)
    assert.equal(stored.version, 1)
  } finally {
    reopened.close()
  }
})

test('requestId deduplicates lost-ACK retries and rejects payload conflicts', t => {
  const { claims } = openProject(t)
  const first = claims.claim(vale, 'task-dedup', {
    topic: 'export',
    requestId: 'req-100',
    outPath: 'out/a.json',
  })
  const replay = claims.claim(vale, 'task-dedup', {
    topic: 'export',
    requestId: 'req-100',
    outPath: 'out/a.json',
  })
  assert.deepEqual(replay, first)
  assert.throws(() => claims.claim(vale, 'task-other', {
    topic: 'export',
    requestId: 'req-100',
    outPath: 'out/a.json',
  }), /requestId conflict/)
  assert.throws(() => claims.claim(vale, 'task-dedup', {
    topic: 'export',
    requestId: 'req-100',
    outPath: 'out/different.json',
  }), /requestId conflict/)
  assert.throws(() => claims.claim(reed, 'task-dedup', {
    topic: 'export',
    requestId: 'req-100',
    outPath: 'out/a.json',
  }), /already claimed/)
})
