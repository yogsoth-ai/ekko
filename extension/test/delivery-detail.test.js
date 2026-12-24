'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Driver } = require('../driver')

for (const [phase, expected] of [
  ['interrupt', /打断.*未粘贴/],
  ['paste', /粘贴.*未发送回车/],
  ['writing', /写入.*未确认/],
  ['submitted', /已发送回车.*未确认开始/],
]) {
  test('blocked detail distinguishes ' + phase + ' timeout without exposing a draft', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const writes = []
    const driver = new Driver('gemini', (data, ack) => {
      writes.push(data)
      if (phase !== 'writing') ack?.()
    }, () => {}, { timeout: 500 })
    driver.screen(phase === 'interrupt' ? 'busy' : 'idle')
    driver.deliver('PEER Reed', 'private-text', () => {})
    if (phase === 'writing' || phase === 'submitted') {
      driver.screen('blocked', '▄▄▄▄▄▄\n > [Ekko · PEER Reed] private-text\n▀▀▀▀▀▀\n workspace /model\n demo Auto')
      t.mock.timers.tick(80)
    }
    const before = writes.slice()
    t.mock.timers.tick(600)
    assert.equal(driver.state, 'blocked')
    assert.match(driver.detail, expected)
    assert.doesNotMatch(driver.detail, /private-text|Reed/)
    driver.screen('blocked', 'unrecognised frame')
    assert.match(driver.detail, expected)
    assert.deepEqual(writes, before)
    driver.screen('idle')
    assert.equal(driver.detail, '')
    driver.screen('blocked')
    assert.doesNotMatch(driver.detail, expected)
  })
}

test('manual input clears the previous failure before control is returned', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const driver = new Driver('gemini', () => {}, () => {}, { timeout: 500 })
  driver.screen('idle')
  driver.deliver('USER Pthahnix', 'test', () => {})
  t.mock.timers.tick(600)
  assert.match(driver.detail, /未发送回车/)
  driver.input('\r')
  assert.match(driver.detail, /输入保护/)
  driver.release()
  assert.doesNotMatch(driver.detail, /未发送回车/)
})

test('a real confirmation during interruption is not reported as a timeout', () => {
  const writes = []
  const driver = new Driver('claude', data => writes.push(data), () => {})
  driver.screen('busy')
  driver.deliver('PEER Reed', 'test', () => {})
  driver.screen('blocked', 'Permission required\nEnter to confirm')
  assert.match(driver.detail, /等待确认/)
  assert.doesNotMatch(driver.detail, /超时/)
  assert.deepEqual(writes, ['\x1b'])
})
