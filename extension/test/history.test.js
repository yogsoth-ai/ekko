'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { recipients } = require('../history')

const owner = { id: 'human', name: 'Pthahnix', icon: '' }
const vega = { id: 'a', name: 'Vega', icon: 'star-full' }
const reed = { id: 'b', name: 'Reed', icon: 'flame' }
const lin = { id: 'c', name: '林', icon: 'leaf' }
const team = [vega, reed, lin]

test('broadcast reaches the active team except the sender', () => {
  assert.deepEqual(recipients('pause', owner.id, team), team)
  assert.deepEqual(recipients('pause', reed.id, team), [vega, lin])
})

test('mentions select one copy per target, including explicit reports to the user', () => {
  assert.deepEqual(recipients('@Pthahnix 完成', vega.id, team), [owner])
  assert.deepEqual(recipients('请@林、@Reed，@林。\n@Pthahnix', vega.id, team), [lin, reed, owner])
})

test('reject the whole send for unknown, malformed or self targets', () => {
  for (const body of ['@', '@！', '@ Reed', '@@Reed', '@Reed@林', '@Reed @Gone', '@...', '＠Reed']) {
    assert.throws(() => recipients(body, vega.id, team), /recipient/, body)
  }
  assert.throws(() => recipients('@Reed @Vega', vega.id, team), /self/)
  assert.throws(() => recipients('@Pthahnix', owner.id, team), /self/)
})

test('addresses in code or email are literal text', () => {
  const body = 'hi @Reed. me+dev@example.org `@林`\n```js\n@decorator\n```\n~~~\n@Vega\n~~~'
  assert.deepEqual(recipients(body, owner.id, team), [reed])
  assert.deepEqual(recipients('`@Reed` me@example.com', lin.id, team), [vega, reed])
})
