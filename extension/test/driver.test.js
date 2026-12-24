'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {Driver, classify, paste, interrupt} = require('../driver')

const idle = {codex:'› Ask Codex to do anything',claude:'❯ ',gemini:'│ >   Type your message or @path/to/file'}
const running = {codex:'• Working (5s • esc to interrupt)',claude:'✶ Working… (esc to interrupt)',gemini:'⠼ Running… (esc to cancel, 4s)'}
function confirmClaude(driver, body) {
  driver.screen('blocked','──────\n❯ '+body+'\n──────\n  ⏵⏵ bypass permissions on')
}

function mock(cli = 'codex', timeout = 1000) {
  const writes = [], events = []
  const d = new Driver(cli, (s,done) => { writes.push(s); done?.() }, () => {}, {timeout})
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

test('Claude trust navigation still takes control and preserves an untouched launch task',()=>{
  const initialTask='review seed 17'
  for (const key of ['\x1b[B','x']) {
    const writes=[]
    const d=new Driver('claude',data=>writes.push(data),()=>{},{initialTask})
    const trust='Trust this folder?\n❯ No, exit\n Yes, I trust this folder\n enter to confirm · esc to cancel'
    d.screen(classify('claude',trust),trust)
    d.deliver('A','skip',()=>{})
    assert.deepEqual(writes,[])
    d.input(key)
    d.input('\r')
    d.screen('busy')
    d.deliver('A','skip',()=>{})
    assert.deepEqual(writes,[key,'\r'])
    d.release()
    d.deliver('A','stop',()=>{})
    d.screen('blocked','──────\n❯ '+initialTask+'\n──────\n  ⏵⏵ auto mode on')
    assert.deepEqual(writes.slice(2),key==='x'?['\x1b']:['\x1b','\x03'])
    d.end()
  }
})

test('the Claude bypass warning requires manual input and only preserves an untouched initial task',()=>{
  const initialTask='original assignment'
  const menu='WARNING: Claude Code running in Bypass Permissions mode\n❯ No, exit\n Yes, I accept\n enter to confirm · esc to cancel'
  for(const key of ['\x1b[B','x']){
    const writes=[]
    const d=new Driver('claude',data=>writes.push(data),()=>{},{initialTask})
    d.screen(classify('claude',menu),menu)
    assert.equal(d.state,'blocked')
    d.deliver('PEER A','skip',()=>{})
    assert.deepEqual(writes,[])
    d.input(key)
    d.input('\r')
    assert.equal(d.state,'manual')
    d.screen('busy')
    d.release()
    d.deliver('USER Pthahnix','stop',()=>{})
    d.screen('blocked','──────\n❯ '+initialTask+'\n──────\n  ⏵⏵ bypass permissions on')
    assert.deepEqual(writes.slice(2),key==='x'?['\x1b']:['\x1b','\x03'])
    d.end()
  }
})

test('returning control cannot reuse the frame before the last human key', () => {
  for (const cli of Object.keys(idle)) {
    for (const frame of ['idle','busy']) {
      const {d,writes,events,deliver}=mock(cli)
      d.screen(frame)
      d.input('x')
      d.screen(frame)
      d.input('y')
      d.release()
      deliver()
      assert.deepEqual(writes,['x','y'],cli+' '+frame)
      assert.deepEqual(events.map(e=>e[0]),['failed'])
      d.screen('idle')
      assert.deepEqual(writes,['x','y'])
      deliver()
      assert.equal(writes.length,3)
      d.end()
    }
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

test('busy peers interrupt once, reject a second send and need a fresh idle screen', async () => {
  for (const cli of Object.keys(idle)) {
    const {d,writes,events,deliver}=mock(cli)
    d.screen('busy')
    deliver()
    deliver()
    d.screen('busy')
    assert.deepEqual(writes,[interrupt(cli)])
    d.screen('idle')
    if(cli==='gemini') {
      d.screen('blocked','▄▄▄▄▄▄\n > [Ekko · A] review\n▀▀▀▀▀▀\n workspace /model\n demo Auto')
      await new Promise(resolve=>setTimeout(resolve,100))
    }
    if(cli==='claude') confirmClaude(d,'[Ekko · A] review')
    assert.equal(writes.join(''),interrupt(cli)+paste('[Ekko · A] review'))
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

test('a visible approval or new draft invalidates an old prompt and cancels an interruption',()=>{
  for (const cli of Object.keys(idle)) {
    for(const msg of ['Waiting for approval...', '1. Approve\n2. Deny', 'Allow this tool?', 'Trust this folder?']) {
      assert.equal(classify(cli, idle[cli]+'\n'+msg),'blocked',cli+' '+msg)
      assert.equal(classify(cli, running[cli]+'\n'+msg),'blocked')
    }
    const {d,writes,events,deliver}=mock(cli)
    d.screen('busy')
    deliver()
    d.screen('blocked',idle[cli]+'\nWaiting for approval...')
    d.screen('idle')
    assert.deepEqual(writes,[interrupt(cli)])
    assert.equal(events.at(-1)[0],'failed')
  }
})
test('a timeout with no fresh prompt leaves the session blocked even after another send', async()=>{
  const {d,writes,events,deliver}=mock('codex',10)
  d.screen('idle')
  deliver()
  assert.notEqual(d.state,'idle')
  await new Promise(resolve=>setTimeout(resolve,30))
  assert.equal(d.state,'blocked')
  deliver()
  assert.equal(writes.length,1)
  assert.equal(events.at(-1)[0],'failed')
  d.screen('idle')
  deliver()
  assert.equal(writes.length,2)
})
test('manual input gets through even if recording a failed receipt throws',()=>{
  const {d,writes}=mock()
  d.screen('busy')
  d.deliver('A','review',s=>{if(s==='failed')throw Error('database locked')})
  d.input('human draft')
  d.screen('idle')
  assert.deepEqual(writes,['\x1b','human draft'])
  assert.equal(d.state,'manual')
})
test('worker confirmation determines submission and a lost connection never acknowledges a write',()=>{
  const events=[]
  let acknowledge
  const d=new Driver('codex',(s,done)=>{acknowledge=done},()=>{})
  d.screen('idle')
  d.deliver('A','review',s=>events.push(s))
  assert.deepEqual(events,[])
  acknowledge(new Error('worker disconnected'))
  assert.deepEqual(events,['failed'])
  assert.equal(d.state,'blocked')
})
test('Gemini commits only a verified paste after the CLI paste guard and never after human input',async()=>{
  for (const manual of [true,false]) {
    const {d,writes,events,deliver}=mock('gemini')
    d.screen('idle')
    deliver()
    assert.deepEqual(writes,['\x1b[200~[Ekko · A] review\x1b[201~'])
    d.screen('blocked','▄▄▄▄▄▄\n > [Ekko · A] review\n▀▀▀▀▀▀\n workspace /model\n demo Auto')
    if(manual)d.input('x')
    await new Promise(resolve=>setTimeout(resolve,110))
    assert.deepEqual(writes.slice(1),[manual?'x':'\r'])
    assert.equal(events.at(-1)[0],manual?'failed':'submitted')
  }
})
test('a transient empty Claude composer after Escape cannot merge old and new requests',async()=>{
  for (const restore of ['auto','draft','manual','empty','merged']) {
    const {d,deliver,writes}=mock('claude')
    d.screen('idle')
    deliver()
    confirmClaude(d,'[Ekko · A] review')
    d.screen('busy')
    d.deliver('B','replace',()=>{})
    d.screen('idle')
    assert.deepEqual(writes.slice(2),['\x1b'])
    if (restore==='auto' || restore==='draft') {
      const draft=restore==='auto'?'[Ekko · A] review':'human draft'
      d.screen('blocked','──────\n❯ '+draft+'\n──────\n  ⏵⏵ bypass permissions on')
      d.screen('idle')
    }
    if(restore==='manual') { d.input('x'); d.release() }
    await new Promise(resolve=>setTimeout(resolve,200))
    const after=writes.slice(3)
    if (restore==='empty' || restore==='merged') {
      assert.deepEqual(after,[paste('[Ekko · B] replace').slice(0,-1)])
      const extra=restore==='merged'?'[Ekko · A] review':''
      d.screen('blocked','──────\n❯ '+extra+'[Ekko · B] replace\n──────\n  ⏵⏵ bypass permissions on')
      assert.deepEqual(writes.slice(4),extra?[]:['\r'])
      assert.equal(d.state,extra?'blocked':'submitting')
    } else if (restore==='auto') {
      confirmClaude(d,'[Ekko · B] replace')
      assert.deepEqual(writes.slice(3),['\x03',paste('[Ekko · B] replace').slice(0,-1),'\r'])
    } else assert.deepEqual(after,restore==='manual'?['x']:[])
    d.end()
  }
})

test('Claude clears only its exact restored automatic task before replacing it',()=>{
  for(const match of [true,false]){
    const {d,deliver,writes,events}=mock('claude')
    d.screen('idle')
    deliver()
    confirmClaude(d,'[Ekko · A] review')
    d.screen('busy')
    d.deliver('B','replace',s=>events.push([s]))
    const line = match ? '[Ekko · A] review' : '[Ekko · A] review human'
    d.screen('blocked','──────\n❯\u00a0'+line+' \n──────\n  ⏵⏵ auto mode on')
    d.screen('blocked','──────\n❯\u00a0'+line+' \n──────\n  ⏵⏵ auto mode on')
    d.screen('idle')
    if (match) confirmClaude(d,'[Ekko · B] replace')
    assert.deepEqual(writes.slice(2),match?['\x1b','\x03',paste('[Ekko · B] replace').slice(0,-1),'\r']:['\x1b'])
  }
})
test('a historical prompt, unknown draft or missing PTY does not authorize a write',()=>{
  assert.equal(classify('codex','› Ask Codex to do anything\nPS D:\\tmp>',1),'blocked')
  assert.equal(classify('gemini',' >   Type your message or @path/to/file\nnew status',1),'blocked')
  assert.equal(classify('claude','❯ \nnew status',0),'blocked')
  const {d,writes,deliver}=mock('gemini')
  d.screen('idle')
  deliver()
  d.screen('blocked','▄▄▄▄▄▄\n > [Ekko · A] review extra\n▀▀▀▀▀▀\n workspace /model\n demo Auto')
  assert.equal(d.state,'blocked')
  assert.equal(writes.length,1)
})

test('Gemini YOLO only recognizes a star in the active input box and confirms the exact paste',async()=>{
  const box=value=>' YOLO Ctrl+Y\n▄▄▄▄▄▄\n *   '+value+'\n▀▀▀▀▀▀\n workspace /model\n demo Auto'
  const idle=box('Type your message or @path/to/file')
  const working='Thinking... (esc to cancel, 18s)\n'+idle
  assert.equal(classify('gemini',working,3),'busy')
  assert.equal(classify('gemini',idle,5),'idle')
  const narrow=idle.replace('Ctrl+Y','Ctrl+Y\n')
  assert.equal(classify('gemini',narrow,3),'idle')
  assert.equal(classify('gemini',narrow.replace('Ctrl+Y\n','Ctrl+Y\n  draft'),3),'blocked')
  assert.equal(classify('gemini',box('unfinished'),2),'blocked')
  assert.equal(classify('gemini','*   Type your message or @path/to/file',0),'blocked')
  assert.equal(classify('gemini',idle.replace(' YOLO Ctrl+Y','unknown'),2),'blocked')
  assert.equal(classify('gemini',idle.replace('▄▄▄▄▄▄',''),2),'blocked')
  assert.equal(classify('gemini',idle.replace('/model',''),2),'blocked')
  const {d,writes}=mock('gemini')
  d.screen('busy',working)
  d.deliver('PEER A','review\nseed 17',()=>{})
  d.screen('idle',idle)
  d.screen('blocked',box('[Ekko · PEER A] review\n   seed 17'))
  await new Promise(resolve=>setTimeout(resolve,100))
  assert.deepEqual(writes,['\x1b','\x1b[200~[Ekko · PEER A] review\nseed 17\x1b[201~','\r'])
  d.end()
})

test('Gemini accepts the thin YOLO box in VS Code, keeping approvals and drafts blocked',async()=>{
  const box=value=>' YOLO Ctrl+Y\n\n ? for shortcuts\n──────\n * '+value+'\n──────\n workspace /model\n demo Auto'
  const idle=box('Type your message or @path/to/file')
  assert.equal(classify('gemini',idle,4),'idle')
  assert.equal(classify('gemini',idle,7),'idle')
  assert.equal(classify('gemini',idle.replace('YOLO','?'),4),'blocked')
  assert.equal(classify('gemini',box('work in progress'),4),'blocked')
  assert.equal(classify('gemini','Allow execution of Shell?\n'+idle,5),'blocked')
  const {d,deliver,writes}=mock('gemini')
  d.screen('idle',idle)
  deliver()
  d.screen('blocked',box('[Ekko · A] review'))
  await new Promise(resolve=>setTimeout(resolve,100))
  assert.deepEqual(writes,['\x1b[200~[Ekko · A] review\x1b[201~','\r'])
  d.end()
})

test('Gemini redraws its history before the active composer on cancellation',()=>{
  const {d,writes,deliver}=mock('gemini')
  d.screen('busy')
  deliver()
  d.screen('blocked','▄▄▄▄▄▄\n > [Ekko · A] prior task\n▀▀▀▀▀▀')
  assert.equal(d.state,'interrupting')
  const text='ℹ Request cancelled.\n▄▄▄▄▄▄\n >   Type your message or @path/to/file\n▀▀▀▀▀▀\n workspace (/directory) sandbox /model\n demo no sandbox Auto'
  d.screen(classify('gemini',text,5),text)
  assert.equal(writes.length,2)
})
test('a new idle screen after a busy frame releases the confirmed submission',()=>{
  const {d,deliver}=mock()
  d.screen('idle')
  deliver()
  d.screen('busy')
  d.screen('idle')
  assert.equal(d.state,'idle')
})

test('Gemini never commits a partial redraw or an obsolete draft between paste and Enter',async()=>{
  for (const complete of [true,false]) {
    const {d,writes,deliver}=mock('gemini',500)
    d.screen('idle')
    deliver()
    d.screen('blocked','▄▄▄▄▄▄\n > [Ekko · A] prior\n▀▀▀▀▀▀')
    d.screen('blocked','▄▄▄▄▄▄\n >   Type your message or @path/to/file\n▀▀▀▀▀▀\n workspace /model\n demo Auto')
    assert.equal(d.state,'submitting')
    d.screen('blocked','▄▄▄▄▄▄\n > [Ekko · A] review\n▀▀▀▀▀▀\n workspace /model\n demo Auto')
    d.screen('blocked','▄▄▄▄▄▄\n > [Ekko · A] prior\n▀▀▀▀▀▀')
    await new Promise(resolve=>setTimeout(resolve,100))
    assert.equal(writes.length,1)
    if(complete)d.screen('blocked','▄▄▄▄▄▄\n > [Ekko · A] review\n▀▀▀▀▀▀\n workspace /model\n demo Auto')
    await new Promise(resolve=>setTimeout(resolve,100))
    assert.deepEqual(writes.slice(1),complete?['\r']:[])
    d.end()
  }
})

test('the first Claude interrupt recognises only an untouched startup task',()=>{
  const initialTask='Read the skill.\nTask:\nverify seed 17'
  for (const draft of [initialTask,initialTask+'x','[Pasted text #1 +3 lines]','Allow this tool?',null]) {
    const writes=[]
    const driver=new Driver('claude',(data,ack)=>{writes.push(data);ack?.()},()=>{},{initialTask})
    driver.screen('busy')
    if (draft===null) {
      driver.input('x')
      driver.release()
      driver.screen('busy')
    }
    driver.deliver('Vega','stop',()=>{})
    driver.screen('blocked','──────\n❯ '+(draft??initialTask)+'\n──────\n  ⏵⏵ auto mode on')
    driver.screen('idle')
    if (draft===initialTask) confirmClaude(driver,'[Ekko · Vega] stop')
    assert.deepEqual(writes,draft===initialTask?['\x1b','\x03',paste('[Ekko · Vega] stop').slice(0,-1),'\r']:draft===null?['x','\x1b']:['\x1b'])
    driver.end()
  }
})

test('Claude paste phase submits collapsed multi-line paste chips without trusting stray chips', () => {
  const multiline = 'line 1\nline 2\nline 3\nline 4'
  const { d, writes, events } = mock('claude')
  d.screen('idle')
  d.deliver('USER Pthahnix', multiline, (status, reason) => events.push([status, reason]))
  // Claude collapses the 4-line pasted payload into a chip (+3 lines).
  confirmClaude(d, '[Pasted text #1 +3 lines]')
  assert.deepEqual(writes, [paste('[Ekko · USER Pthahnix] ' + multiline).slice(0, -1), '\r'])
  assert.equal(events.at(-1)[0], 'submitted')
  d.end()

  // Long single-line paste collapsed into a chip also submits cleanly.
  const longText = 'a'.repeat(240)
  const longRun = mock('claude')
  longRun.d.screen('idle')
  longRun.d.deliver('USER Pthahnix', longText, (status, reason) => longRun.events.push([status, reason]))
  confirmClaude(longRun.d, '[Pasted text #2]')
  assert.equal(longRun.writes.length, 2)
  assert.equal(longRun.writes[1], '\r')
  assert.equal(longRun.events.at(-1)[0], 'submitted')
  longRun.d.end()

  // A short single-line message must never match an unrelated collapsed chip.
  const shortRun = mock('claude')
  shortRun.d.screen('idle')
  shortRun.deliver()
  confirmClaude(shortRun.d, '[Pasted text #1 +3 lines]')
  assert.equal(shortRun.writes.length, 1)
  assert.equal(shortRun.events.at(-1)[0], 'failed')
  shortRun.d.end()
})
