'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  PROTOCOL_VERSION,
  encodeFrame,
  isLegacyRequest,
  isClientFrame,
  createLineDecoder
} = require('../daemon-protocol')

test('distinguishes legacy one-shot ekko.cjs payloads from persistent client frames', () => {
  assert.equal(isLegacyRequest({ token: 'abc', request: { type: 'members' } }), true)
  assert.equal(isLegacyRequest({ type: 'hello', version: PROTOCOL_VERSION }), false)
  assert.equal(isClientFrame({ type: 'hello', clientId: 'c1', role: 'vscode' }), true)
  assert.equal(isClientFrame({ type: 'attach', id: 's1', cols: 120, rows: 32 }), true)
  assert.equal(isClientFrame({ type: 'unknown' }), false)
})

test('decodes fragmented and coalesced NDJSON frames without losing data', () => {
  const received = []
  const errors = []
  const push = createLineDecoder(msg => received.push(msg), err => errors.push(err))

  const combined = encodeFrame({ type: 'hello', clientId: 'v1' }) + encodeFrame({ type: 'ping', id: 7 })
  push(combined.slice(0, 12))
  assert.equal(received.length, 0)
  push(combined.slice(12, 30))
  push(combined.slice(30))

  assert.equal(errors.length, 0)
  assert.deepEqual(received, [
    { type: 'hello', clientId: 'v1' },
    { type: 'ping', id: 7 }
  ])
})

test('rejects oversized buffers and malformed JSON frames cleanly', () => {
  const errors = []
  const pushBig = createLineDecoder(() => {}, err => errors.push(err), { maxBytes: 32 })
  pushBig('x'.repeat(40))
  assert.equal(errors[0].code, 'ERR_FRAME_TOO_LARGE')

  const badErrors = []
  const pushBad = createLineDecoder(() => {}, err => badErrors.push(err))
  pushBad('{not-json}\n')
  assert.equal(badErrors[0].code, 'ERR_INVALID_JSON')
})
