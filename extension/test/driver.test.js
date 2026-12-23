'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {Driver, classify, paste, interrupt} = require('../driver')

const idle = {codex:'› Ask Codex to do anything',claude:'❯ ',gemini:'│ >   Type your message or @path/to/file'}
const running = {codex:'• Working (5s • esc to interrupt)',claude:'✶ Working… (esc to interrupt)',gemini:'⠼ Running… (esc to cancel, 4s)'}
function mock(cli = 'codex', timeout = 1000) {
  const writes = [], events = []
  const d = new Driver(cli, s => writes.push(s), () => {}, timeout)
  const deliver = () => d.deliver('A', 'review', (status,reason) => events.push([status,reason]))
  return {d,writes,events,deliver}
}

test('trust, non-empty drafts, prompts and unknown screens cannot receive automation', () => {
  for (const cli of Object.keys(idle)) {
    for (const s of ['PS D:\\work> ', '❯ No, exit\nYes, I trust this repository\nenter to confirm · esc to cancel',
      'Do you trust the files in this folder?\n● 1. Trust folder', 'Allow this command?\n› 1. Yes, proceed',
      '› unfinished text', '❯ unfinished text', '│ >  unfinished text', 'Loading...']) {
      assert.equal(classify(cli, s), 'blocked', s)
    }
    assert.equal(classify(cli,idle[cli]),'idle')
    assert.equal(classify(cli,running[cli]),'busy')
  }
})

test('the first human key cancels every remaining automatic write, even after release', () => {
  const {d,writes,events,deliver}=mock()
  d.screen('busy')
  deliver()
  d.input('你')
  assert.equal(d.state,'manual')
  d.screen('idle')
  deliver()
  assert.deepEqual(writes,[interrupt('codex'),'你'])
  assert.deepEqual(events.map(e=>e[0]),['interrupting','failed','failed'])
  d.release()
  d.screen('idle')
  assert.equal(writes.length,2)
  deliver()
  assert.deepEqual(writes,[interrupt('codex'),'你',paste('[Ekko · A] review')])
  assert.equal(events.at(-1)[0],'submitted')
})

test('busy peers interrupt once, reject a second send and need a fresh idle screen', () => {
  for (const cli of Object.keys(idle)) {
    const {d,writes,events,deliver}=mock(cli)
    d.screen('busy')
    deliver()
    deliver()
    d.screen('busy')
    assert.deepEqual(writes,[interrupt(cli)])
    d.screen('idle')
    assert.deepEqual(writes,[interrupt(cli),paste('[Ekko · A] review')])
    d.screen('busy')
    assert.deepEqual(events.map(e=>e[0]),['interrupting','failed','submitted','working'])
  }
})

test('exit during interruption or timeout never replays the message', async () => {
  for (const exit of [true,false]) {
    const {d,writes,events,deliver}=mock('codex',12)
    d.screen('busy')
    deliver()
    if (exit) d.end()
    await new Promise(resolve=>setTimeout(resolve,30))
    d.screen('idle')
    assert.equal(writes.length,1)
    assert.equal(events.at(-1)[0],'failed')
  }
})

test('block embedded escape sequences, frame multi-line data and Enter together', () => {
  const {d,writes}=mock()
  d.screen('idle')
  assert.throws(()=>d.deliver('B','\x1b[201~\rmalicious',()=>{}))
  d.deliver('B','/quit\nsecond',()=>{})
  assert.deepEqual(writes,['\x1b[200~[Ekko · B] /quit\nsecond\x1b[201~\r'])
})

test('one submission cannot merge with another before the screen responds', () => {
  const {d,writes,events,deliver}=mock()
  d.screen('idle')
  deliver()
  deliver()
  assert.equal(writes.length,1)
  assert.equal(events.at(-1)[0],'failed')
  d.end()
  deliver()
  assert.equal(writes.length,1)
})
