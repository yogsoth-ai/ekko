'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Driver, classify } = require('../driver')

const composer = body => '────────────\n❯ ' + body + '\n────────────\n  ⏵⏵ bypass permissions on'

function interrupted(t, sender, body = 'continue review') {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const writes = []
  const statuses = []
  const driver = new Driver('claude', (data, ack) => {
    writes.push(data)
    ack?.()
  }, () => {}, { initialTask: 'prior request' })
  const paint = text => driver.screen(classify('claude', text, 1), text)
  driver.screen('busy')
  driver.deliver(sender, body, status => statuses.push(status))
  paint(composer(''))
  t.mock.timers.tick(125)
  const expected = '[Ekko · ' + sender + '] ' + body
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

for (const route of ['idle','cleared']) {
  test('Claude waits for the actual paste after '+route+' before sending Enter', () => {
    const writes=[], statuses=[]
    const driver=new Driver('claude',(data,ack)=>{ writes.push(data); ack?.() },()=>{},{initialTask:'prior request'})
    const paint=text=>driver.screen(classify('claude',text,1),text)
    driver.screen(route==='idle'?'idle':'busy')
    driver.deliver('USER Pthahnix','检查输入',s=>statuses.push(s))
    if (route==='cleared') {
      paint(composer('prior request'))
      paint(composer(''))
      assert.deepEqual(writes.splice(0,2),['\x1b','\x03'])
    }
    const expected='[Ekko · USER Pthahnix] 检查输入'
    assert.deepEqual(writes,['\x1b[200~'+expected+'\x1b[201~'])
    paint(composer(expected.slice(0,10)))
    assert.equal(writes.length,1)
    paint(composer(expected))
    paint(composer(expected))
    driver.screen('busy')
    assert.deepEqual(writes.slice(1),['\r'])
    assert.deepEqual(statuses.slice(-2),['submitted','working'])
    driver.end()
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

test('Claude waits for the rest of a Chinese paste across soft wraps', t => {
  const { paint, expected, writes } = interrupted(t, 'USER Pthahnix', '请核对导出结果和交接记录')
  const wrapped = expected.replace('核对', '核对\n  ')
  paint(composer(wrapped.slice(0, -4)))
  assert.equal(writes.length, 2)
  paint(composer(wrapped))
  assert.deepEqual(writes.slice(2), ['\r'])
})

test('a confirmation above a matching Claude composer stops the pending Enter', t => {
  const { paint, expected, writes, statuses } = interrupted(t, 'PEER Reed')
  paint(composer(expected.slice(0, 9)))
  paint('Permission required\nEnter to confirm\n' + composer(expected))
  paint(composer(expected))
  assert.equal(writes.length, 2)
  assert.deepEqual(statuses, ['interrupting', 'failed'])
})

test('a tall Claude paste cannot push the approval above it past the screen check', t => {
  const body = Array.from({length:14}, (_,i)=>'line '+i).join('\n')
  const { paint, expected, writes, statuses } = interrupted(t, 'PEER Reed', body)
  paint('Permission required\nEnter to confirm\n' + composer(expected))
  paint(composer(expected))
  assert.equal(writes.length, 2)
  assert.deepEqual(statuses, ['interrupting', 'failed'])
})

test('approval words quoted by the sender in the verified message do not block Enter', t => {
  const { paint, expected, writes } = interrupted(t, 'PEER Reed', 'Explain the text Enter to confirm')
  paint(composer(expected))
  assert.deepEqual(writes.slice(2), ['\r'])
})
