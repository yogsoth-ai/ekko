'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {createLease} = require('../transport/lease')

test('only real input revokes queued writes and handback requires a fresh idle binding', () => {
  const lease = createLease(12)
  for (const kind of ['telemetry','resize','terminal-response','output']) lease.observe(kind)
  lease.check(12)
  lease.observe('input')
  assert.equal(lease.owner,'human')
  assert.equal(lease.generation,13)
  assert.throws(()=>lease.check(12))
  assert.throws(()=>lease.check(13))
  const ready = {state:'idle',writerReleased:true,approval:false}
  for (const patch of [{approval:true},{state:'busy'},{writerReleased:false}]) {
    assert.throws(()=>lease.handback(13,{...ready,...patch}))
  }
  lease.observe('input')
  assert.throws(()=>lease.handback(13,ready))
  lease.handback(14,ready)
  assert.throws(()=>lease.check(12))
  assert.throws(()=>lease.check(14))
  lease.check(15)
  lease.revoke()
  assert.throws(()=>lease.check(15))
  assert.throws(()=>lease.handback(16,ready))
  assert.throws(()=>createLease(-1))
})

const {EventEmitter} = require('node:events')
const {PassThrough} = require('node:stream')
const {createAdapter} = require('../transport')

function fixture(cli, options = {}) {
  const child = Object.assign(new EventEmitter(),{
    stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),
    kill() { this.killed = true }
  })
  const frames = [], receipts = [], lease = createLease(7)
  child.stdin.on('data',data=>{
    assert.equal(data.toString().split('\n').length,2)
    frames.push(JSON.parse(data))
  })
  let launch
  const adapter = createAdapter(cli,{
    command:{file:'cli',prefix:[]},cwd:process.cwd(),env:{},lease,generation:7,
    onReceipt:r=>receipts.push(r),
    spawn(file,args,opts) { launch = {file,args,...opts}; return child },
    ...options
  })
  const send = frame=>child.stdout.write(JSON.stringify({jsonrpc:'2.0',...frame})+'\n')
  const reply = (result,id=frames.at(-1).id)=>send({id,result})
  return {adapter,child,lease,launch,frames,receipts,send,reply}
}

function codex() {
  const f = fixture('codex')
  assert.deepEqual(f.launch.args,['app-server','--stdio'])
  assert.equal(f.frames[0].method,'initialize')
  assert.throws(()=>f.adapter.prompt(7,1,'early'))
  f.reply({userAgent:'codex'})
  assert.deepEqual(f.frames.slice(1).map(m=>m.method),['initialized','thread/start'])
  f.reply({thread:{id:'thread'}})
  f.adapter.prompt(7,21,'line\n二')
  assert.deepEqual(f.frames.at(-1).params,{threadId:'thread',input:[{type:'text',text:'line\n二'}]})
  return f
}

function turn(method,id='one',threadId='thread',status='inProgress') {
  return {method:'turn/'+method,params:{threadId,turn:{id,status}}}
}

for (const early of [true,false]) test('Codex correlates started '+(early?'before':'after')+' response', () => {
  const {adapter,send,reply,frames,receipts} = codex()
  const request = frames.at(-1).id
  adapter.interrupt(7)
  send(turn('started','two'))
  send(turn('started','one','other'))
  reply({turn:{id:'two'}},934)
  const accept = ()=>reply({turn:{id:'one',status:'inProgress'}},request)
  const start = ()=>send(turn('started'))
  if (early) start()
  else accept()
  assert.equal(frames.length,4)
  if (early) accept()
  else start()
  start()
  accept()
  adapter.interrupt(7)
  assert.equal(frames.length,5)
  assert.equal(frames[4].method,'turn/interrupt')
  assert.deepEqual(frames[4].params,{threadId:'thread',turnId:'one'})
  reply({})
  send(turn('completed','two','thread','completed'))
  assert.throws(()=>adapter.prompt(7,22,'too soon'))
  send(turn('completed','one','thread','interrupted'))
  send(turn('completed','one','thread','interrupted'))
  assert.deepEqual(receipts.map(r=>r.status),['submitted','working','interrupted'])
  assert.equal(receipts[1].turnId,'one')
  assert.equal(receipts[1].messageId,21)
  assert.equal(adapter.state,'idle')
  assert.throws(()=>adapter.prompt(7,21,'duplicate'))
  adapter.prompt(7,22,'next')
  send(turn('started'))
  reply({turn:{id:'two'}})
  assert.equal(receipts.at(-1).status,'submitted')
  send(turn('completed','two','thread','completed'))
  assert.equal(receipts.at(-1).status,'completed')
})

test('takeover cancels even a deferred interrupt, late receipts cannot advance the binding', () => {
  const {adapter,lease,reply,send,frames,receipts} = codex()
  adapter.interrupt(7)
  reply({turn:{id:'one'}})
  lease.observe('input')
  send(turn('started'))
  assert.equal(frames.length,4)
  assert.deepEqual(receipts.map(r=>r.status),['submitted'])
  assert.throws(()=>adapter.interrupt(7))
  assert.throws(()=>adapter.prompt(7,22,'lost'))
})

test('a completed turn racing ahead of its reply can never be interrupted', () => {
  const {adapter,reply,send,frames,receipts} = codex()
  adapter.interrupt(7)
  send(turn('started'))
  send(turn('completed','one','thread','completed'))
  reply({turn:{id:'one'}})
  assert.equal(frames.length,4)
  assert.equal(receipts.at(-1).status,'completed')
})

test('disconnect freezes unknown delivery, explicit rejection is terminal and redacted', () => {
  const f = codex()
  f.child.stdin.emit('error',Error('private'))
  f.child.emit('close',1)
  assert.deepEqual(f.receipts.map(r=>r.status),['unknown'])
  assert.throws(()=>f.adapter.prompt(7,21,'retry'))
  const g = codex()
  g.send({id:g.frames.at(-1).id,error:{message:'private'}})
  assert.equal(g.receipts[0].status,'failed')
  assert.equal(g.adapter.state,'idle')
  assert.doesNotMatch(JSON.stringify([...f.receipts,...g.receipts]),/private|line/)
})

test('approval requests suspend automatic control without a PTY fallback', () => {
  const f = codex()
  f.send({id:1,method:'item/commandExecution/requestApproval',params:{}})
  assert.throws(()=>f.adapter.interrupt(7))
  assert.equal(f.frames.length,4)
  assert.equal(f.adapter.state,'blocked')
})
