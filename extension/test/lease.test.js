'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { LeaseStore } = require('../lease')

test('atomic version CAS blocks Agent B stale claim and replays Agent A lost ACK idempotently', () => {
  const alive = new Set([1001, 2002])
  const store = new LeaseStore(':memory:', { isAlive: pid => alive.has(pid) })
  try {
    // Agent A claims task at version 0; suppose ACK is lost on the wire.
    const first = store.claim({
      taskId: 'bench-seed-17',
      expectedVersion: 0,
      sessionId: 'sess-a',
      ptyPid: 1001,
      requestId: 'req-a-1'
    })
    assert.equal(first.version, 1)
    assert.equal(first.sessionId, 'sess-a')

    // Agent B attempts to claim from stale snapshot version 0 -> rejected.
    assert.throws(
      () => store.claim({
        taskId: 'bench-seed-17',
        expectedVersion: 0,
        sessionId: 'sess-b',
        ptyPid: 2002,
        requestId: 'req-b-1'
      }),
      { code: 'ERR_VERSION_MISMATCH' }
    )

    // Agent A retries with the exact same requestId -> gets original result idempotently.
    const replay = store.claim({
      taskId: 'bench-seed-17',
      expectedVersion: 0,
      sessionId: 'sess-a',
      ptyPid: 1001,
      requestId: 'req-a-1'
    })
    assert.equal(replay.version, 1)
    assert.equal(replay.idempotentReplay, true)

    // Reusing the same requestId for a different payload is rejected.
    assert.throws(
      () => store.claim({
        taskId: 'other-task',
        expectedVersion: 0,
        sessionId: 'sess-a',
        ptyPid: 1001,
        requestId: 'req-a-1'
      }),
      { code: 'ERR_REQUEST_CONFLICT' }
    )
  } finally {
    store.close()
  }
})

test('live PTY PID fence blocks reassignment even on current version until exit and verification', () => {
  const alive = new Set([1001, 2002])
  const store = new LeaseStore(':memory:', { isAlive: pid => alive.has(pid) })
  try {
    store.claim({ taskId: 'train-run', expectedVersion: 0, sessionId: 'sess-a', ptyPid: 1001, requestId: 'r1' })
    store.markClosing('train-run', 'sess-a')
    assert.equal(store.get('train-run').closing, true)

    // Even while closing or with latest version 1, live PID 1001 blocks reassignment to B.
    assert.throws(
      () => store.claim({
        taskId: 'train-run',
        expectedVersion: 1,
        sessionId: 'sess-b',
        ptyPid: 2002,
        requestId: 'r2',
        forceAfterDeadCheck: true
      }),
      { code: 'ERR_PTY_ALIVE' }
    )

    // Once PID 1001 truly exits, reassignment still requires explicit external-job verification flag.
    alive.delete(1001)
    assert.throws(
      () => store.claim({
        taskId: 'train-run',
        expectedVersion: 1,
        sessionId: 'sess-b',
        ptyPid: 2002,
        requestId: 'r3'
      }),
      { code: 'ERR_VERIFY_REQUIRED' }
    )

    // After explicit verification, B atomically takes over at version 2.
    const takeover = store.claim({
      taskId: 'train-run',
      expectedVersion: 1,
      sessionId: 'sess-b',
      ptyPid: 2002,
      requestId: 'r4',
      forceAfterDeadCheck: true
    })
    assert.equal(takeover.version, 2)
    assert.equal(takeover.sessionId, 'sess-b')
    assert.equal(takeover.ptyPid, 2002)
  } finally {
    store.close()
  }
})

test('explicit release increments version and lets next agent claim without force flag', () => {
  const alive = new Set([1001, 2002])
  const store = new LeaseStore(':memory:', { isAlive: pid => alive.has(pid) })
  try {
    store.claim({ taskId: 'audit', expectedVersion: 0, sessionId: 'sess-a', ptyPid: 1001, requestId: 'c1' })
    const rel = store.release({ taskId: 'audit', sessionId: 'sess-a', expectedVersion: 1, requestId: 'rel1' })
    assert.equal(rel.version, 2)
    assert.equal(rel.state, 'released')

    const next = store.claim({ taskId: 'audit', expectedVersion: 2, sessionId: 'sess-b', ptyPid: 2002, requestId: 'c2' })
    assert.equal(next.version, 3)
    assert.equal(next.sessionId, 'sess-b')
  } finally {
    store.close()
  }
})
