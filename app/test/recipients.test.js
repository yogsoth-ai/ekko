'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { recipients } = require('../media/mentions')

const agents = [
  { id: 'one', name: 'Codex · aaaaa111' },
  { id: 'two', name: 'Claude · bbbbb222' },
  { id: 'three', name: 'Pi · ccccc333' },
  { id: 'four', name: 'Claude · ddddd444', outbound: 'send only' }
]

test('plain text, emails, inline and fenced code broadcast only to reachable sessions', () => {
  const text = 'a@site.org `@pi`\n```ts\n@Codex\n```'
  assert.deepEqual(recipients(text, agents), { to: ['one', 'two', 'three'], broadcast: true })
  assert.throws(() => recipients('hello', []), /可接收/)
})

test('direct mentions preserve order, deduplicate and never fall back to broadcast', () => {
  assert.deepEqual(recipients('＠Pi，@Claude·bbbbb222 @pi 检查', agents), { to: ['three', 'two'], broadcast: false })
  assert.deepEqual(recipients('@Codex · aaaaa111 @two 准备', agents).to, ['one', 'two'])
  for (const body of ['@', '@Claude hi', '@Claude·ddddd444 hi', '@Pi @gone hi', '@Codex · aaaaa222 hi']) {
    assert.throws(() => recipients(body, agents))
  }
})
