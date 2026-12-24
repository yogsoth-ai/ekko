'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Driver, classify } = require('../driver')

const composer = body => '────────────\n❯ ' + body + '\n────────────\n  ⏵⏵ bypass permissions on'

function interrupted(t, sender) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const writes = []
  const statuses = []
  const driver = new Driver('claude', (data, ack) => {
    writes.push(data)
    ack?.()
  }, () => {}, { initialTask: 'prior request' })
  const paint = text => driver.screen(classify('claude', text, 1), text)
  driver.screen('busy')
  driver.deliver(sender, 'continue review', status => statuses.push(status))
  paint(composer(''))
  t.mock.timers.tick(125)
  const expected = '[Ekko · ' + sender + '] continue review'
  assert.deepEqual(writes, ['\x1b', '\x1b[200~' + expected + '\x1b[201~'])
  return { driver, statuses, writes, paint, expected }
}

for (const sender of ['USER Pthahnix', 'PEER Reed']) {
  test('Claude commits a verified ' + sender + ' paste once after a partial redraw', t => {
    const { driver, paint, expected, writes, statuses } = interrupted(t, sender)
    paint(composer(expected.slice(0, 9)))
    assert.equal(writes.length, 2)
    paint(composer(expected))
    paint(composer(expected))
    driver.screen('busy')
    assert.deepEqual(writes.slice(2), ['\r'])
    assert.deepEqual(statuses, ['interrupting', 'submitted', 'working'])
  })
}

test('Claude never commits an incomplete paste on timeout', t => {
  const { paint, expected, writes, statuses } = interrupted(t, 'PEER Reed')
  paint(composer(expected.slice(0, 9)))
  t.mock.timers.tick(5100)
  paint(composer(expected))
  assert.equal(writes.length, 2)
  assert.deepEqual(statuses, ['interrupting', 'failed'])
})

test('manual input cancels an interrupted paste between redraws', t => {
  const { driver, paint, expected, writes } = interrupted(t, 'USER Pthahnix')
  paint(composer(expected.slice(0, 9)))
  driver.input('human edit')
  paint(composer(expected))
  assert.deepEqual(writes.slice(2), ['human edit'])
})
