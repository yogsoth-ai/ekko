'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {Driver, classify} = require('../driver')

function paste(t, source) {
  const writes = [], receipts = []
  const driver = new Driver('claude', (data, ack) => {
    writes.push(data)
    ack?.()
  }, () => {})
  t.after(() => driver.end())
  function paint(draft, above = '', below = '') {
    const text = above + '────────────\n❯ ' + draft + '\n────────────\n  ⏵⏵ bypass permissions on' + below
    driver.screen(classify('claude', text, 1), text)
  }
  const body = '请检查以下终端输出\n  ❯ pending input\n  end'
  paint('')
  driver.deliver(source, body, status => receipts.push(status))
  const expected = '[Ekko · ' + source + '] ' + body
  assert.deepEqual(writes, ['\x1b[200~' + expected + '\x1b[201~'])
  return {paint, expected, writes, receipts, driver}
}

for (const source of ['USER Pthahnix', 'PEER Reed']) {
  test('Claude submits a quoted prompt once after full echo from ' + source, t => {
    const {paint, expected, writes, receipts, driver} = paste(t, source)
    paint(expected.slice(0, -4))
    assert.equal(writes.length, 1)
    paint(expected)
    assert.deepEqual(writes.slice(1), ['\r'])
    paint(expected)
    driver.screen('busy')
    assert.deepEqual(receipts, ['submitted', 'working'])
    assert.equal(writes.length, 2)
  })
}

test('a quoted prompt cannot hide a changed draft or confirmation', t => {
  for (const [above, below, extra] of [
    ['', '\n❯ new unframed draft', ''],
    ['Enter to confirm\n', '', ''], ['', '\nPermission required', ''], ['', '', ' edit'],
    ['', '', '\n────────────\n❯ '],
  ]) {
    const {paint, expected, writes} = paste(t, 'PEER Reed')
    paint(expected + extra, above, below)
    assert.equal(writes.length, 1)
  }
})
