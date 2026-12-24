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

test('owner offline moves claim to suspect and only one peer acquires inspect lock', t => {
  const { claims } = openProject(t)
  const lyra = { id: 'lyra-1', name: 'Lyra' }
  const vesper = { id: 'vesper-1', name: 'Vesper' }
  const initial = claims.claim(vale, 'export-job', { pid: 9001, outPath: 'out/export.json' })

  const affected = claims.markOwnerOffline(vale.id, 'pty_exit')
  assert.equal(affected.length, 1)
  assert.equal(affected[0].state, 'suspect')
  assert.equal(affected[0].reason, 'pty_exit')
  // Direct re-claim must remain blocked while suspect
  assert.throws(() => claims.claim(reed, 'export-job', { expectedVersion: initial.version }), /already claimed/)

  // Three peers race to inspect: only first wins
  const locked = claims.acquireInspect(reed, initial.claimId, { requestId: 'ins-1' })
  assert.equal(locked.state, 'inspecting')
  assert.equal(locked.inspectorId, reed.id)
  assert.deepEqual(claims.acquireInspect(reed, initial.claimId, { requestId: 'ins-1' }), locked)
  assert.throws(() => claims.acquireInspect(lyra, initial.claimId), /already being inspected by Reed/)
  assert.throws(() => claims.acquireInspect(vesper, initial.claimId), /already being inspected by Reed/)

  // If inspector also disconnects, lock falls back to suspect so another peer can inspect
  claims.markOwnerOffline(reed.id, 'inspector_exit')
  const recovered = claims.acquireInspect(lyra, initial.claimId)
  assert.equal(recovered.state, 'inspecting')
  assert.equal(recovered.inspectorId, lyra.id)
})

test('reconcile holds on unknown, running, or uncleaned partial failure and closes on verified success', t => {
  const { claims } = openProject(t)
  const initial = claims.claim(vale, 'export-lost-id', { outPath: 'out/a.json', idempotent: false })
  claims.markOwnerOffline(vale.id, 'disconnect')

  // Step 1: unknown -> hold (still cannot be re-claimed)
  claims.acquireInspect(reed, initial.claimId)
  const r1 = claims.reconcile(reed, initial.claimId, { jobState: 'unknown', sessionExited: true, outputCommitted: false })
  assert.equal(r1.decision, 'hold')
  assert.equal(r1.claim.state, 'suspect')
  assert.throws(() => claims.claim(reed, 'export-lost-id', { expectedVersion: r1.claim.version }), /already claimed/)

  // Step 2: running -> hold
  claims.acquireInspect(reed, initial.claimId)
  const r2 = claims.reconcile(reed, initial.claimId, { jobState: 'running', sessionExited: true, outputCommitted: false })
  assert.equal(r2.decision, 'hold')
  assert.equal(r2.claim.state, 'suspect')

  // Step 3: failed with uncleaned partial output -> hold
  claims.acquireInspect(reed, initial.claimId)
  const r3 = claims.reconcile(reed, initial.claimId, {
    jobState: 'failed', sessionExited: true, outputCommitted: false, partialOutput: true, cleaned: false,
  })
  assert.equal(r3.decision, 'hold')
  assert.equal(r3.claim.state, 'suspect')

  // Step 4: succeeded with committed output -> done
  claims.acquireInspect(reed, initial.claimId)
  const r4 = claims.reconcile(reed, initial.claimId, {
    jobState: 'succeeded', sessionExited: true, outputCommitted: true, summary: 'export verified',
  })
  assert.equal(r4.decision, 'completed')
  assert.equal(r4.claim.state, 'done')
  assert.equal(r4.claim.outputCommitted, true)
})

test('reconcile requires three-factor evidence for takeover and fences stale epoch completions', t => {
  const { claims } = openProject(t)
  const initial = claims.claim(vale, 'export-takeover', { pid: 5001, outPath: 'out/b.json', idempotent: false })
  claims.markOwnerOffline(vale.id, 'pty_exit')
  claims.acquireInspect(reed, initial.claimId)

  // Missing sessionExited evidence for non-idempotent task must fail
  assert.throws(() => claims.reconcile(reed, initial.claimId, {
    jobState: 'dead', sessionExited: false, outputCommitted: false, takeover: true,
  }), /sessionExited/)

  // Valid three-factor evidence grants epoch=2 takeover
  const taken = claims.reconcile(reed, initial.claimId, {
    jobState: 'dead', sessionExited: true, outputCommitted: false, takeover: true, pid: 6002,
  })
  assert.equal(taken.decision, 'taken_over')
  assert.equal(taken.claim.ownerId, reed.id)
  assert.equal(taken.claim.version, 2)
  assert.equal(taken.claim.epoch, 2)
  assert.notEqual(taken.claim.attemptId, initial.attemptId)

  // Late zombie completion from Vale with epoch=1 must be rejected
  assert.throws(() => claims.complete(vale, initial.claimId, { epoch: 1, summary: 'late' }), /stale/)
  assert.throws(() => claims.complete(reed, initial.claimId, { epoch: 1, summary: 'wrong epoch' }), /stale epoch/)

  // New owner with current epoch=2 completes cleanly
  const done = claims.complete(reed, initial.claimId, { epoch: 2, attemptId: taken.claim.attemptId, summary: 'done' })
  assert.equal(done.state, 'done')
  assert.equal(done.summary, 'done')
})

test('commitFenced blocks zombie epoch writers and atomically publishes current epoch', t => {
  const { readFileSync, existsSync } = require('node:fs')
  const { root, claims } = openProject(t)
  const outPath = join(root, 'artifacts', 'export.json')

  const c1 = claims.claim(vale, 'fenced-export', { pid: 7001, outPath, idempotent: false })
  claims.markOwnerOffline(vale.id, 'interrupted')
  claims.acquireInspect(reed, c1.claimId)
  const { claim: c2 } = claims.reconcile(reed, c1.claimId, {
    jobState: 'dead', sessionExited: true, outputCommitted: false, takeover: true, pid: 7002,
  })
  assert.equal(c2.epoch, 2)

  // Current owner epoch=2 commits cleanly
  const committed = claims.commitFenced(reed, c2.claimId, 2, outPath, JSON.stringify({ epoch: 2, ok: true }))
  assert.equal(committed.outputCommitted, true)
  assert.equal(JSON.parse(readFileSync(outPath, 'utf8')).epoch, 2)

  // Late zombie epoch=1 write must fail and leave target file untouched & tmp cleaned up
  assert.throws(
    () => claims.commitFenced(vale, c1.claimId, 1, outPath, JSON.stringify({ epoch: 1, stale: true })),
    /stale/
  )
  assert.equal(JSON.parse(readFileSync(outPath, 'utf8')).epoch, 2)
  assert.equal(existsSync(outPath + '.epoch-1.tmp'), false)
})
