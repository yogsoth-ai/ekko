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

const uuid = 'b091b38c-853c-42c2-b84b-d96d9c9ad431'
test('cc preserves backend, model, environment and process-local hooks', () => {
  const env = {ANTHROPIC_BASE_URL:'http://127.0.0.1:8888',ANTHROPIC_MODEL:'deepseek-fixture',
    ANTHROPIC_AUTH_TOKEN:'private',HTTPS_PROXY:'local'}
  const command = {file:'C:\\my tools\\cc.exe',prefix:['--model','ds alias']}
  const hooks = {Stop:[{hooks:[{type:'command',command:'trusted-hook'}]}]}
  const {launch,adapter,send,receipts,frames} = fixture('claude',{command,env,sessionId:uuid,hooks})
  assert.deepEqual(launch.env,env)
  assert.equal(launch.file,command.file)
  assert.equal(launch.shell,false)
  assert.deepEqual(launch.args.slice(0,-2),[...command.prefix,'-p','--verbose','--input-format','stream-json',
    '--output-format','stream-json','--session-id',uuid])
  assert.equal(launch.args.at(-2),'--settings')
  assert.deepEqual(JSON.parse(launch.args.at(-1)),{hooks})
  adapter.prompt(7,1,'draft')
  assert.equal(frames[0].session_id,uuid)
  assert.equal(frames[0].message.content[0].text,'draft')
  assert.throws(()=>adapter.interrupt(7))
  send({type:'result',session_id:'other',subtype:'success'})
  send({type:'system',session_id:uuid})
  assert.equal(receipts.length,0)
  const assistant = {type:'assistant',session_id:uuid,uuid:'chunk'}
  const result = {type:'result',session_id:uuid,subtype:'success',uuid:'out'}
  send(assistant)
  send(assistant)
  send(result)
  adapter.prompt(7,2,'next')
  send(result)
  send(assistant)
  send({...result,uuid:'next',is_error:true})
  assert.deepEqual(receipts.map(r=>r.status),['working','completed','failed'])
  assert.doesNotMatch(JSON.stringify([launch.args,receipts]),/private/)
})

test('Claude resumes an explicit UUID and leaves conflicting launchers for manual use', () => {
  const {launch} = fixture('claude',{sessionId:uuid,resume:true})
  assert.deepEqual(launch.args.slice(-2),['--resume',uuid])
  assert.throws(()=>fixture('claude',{resume:true}))
  for (const flag of ['--settings=mine','--session-id','--resume','-c','--input-format']) {
    assert.throws(()=>fixture('claude',{command:{file:'cc',prefix:[flag]}}),/conflict/)
  }
})

function gemini() {
  const f = fixture('gemini')
  assert.deepEqual(f.launch.args,['--acp'])
  assert.equal(f.frames[0].params.protocolVersion,1)
  f.child.stderr.write('Project hooks dis')
  f.child.stderr.write('abled in untrusted folder\n')
  f.reply({protocolVersion:1})
  assert.equal(f.frames[1].method,'session/new')
  assert.deepEqual(f.frames[1].params,{cwd:process.cwd(),mcpServers:[]})
  f.reply({sessionId:'gem'})
  assert.equal(f.adapter.state,'idle')
  assert.equal(f.adapter.hooksDisabled,true)
  f.adapter.prompt(7,5,'prompt')
  assert.equal(f.frames[2].method,'session/prompt')
  assert.equal(f.frames[2].params.sessionId,'gem')
  return f
}

test('ACP works without SessionStart and only accepts matching updates and end_turn', () => {
  const {adapter,send,frames,reply,receipts} = gemini()
  assert.throws(()=>adapter.interrupt(7))
  const update = (sessionId,sessionUpdate)=>send({method:'session/update',params:{sessionId,update:{sessionUpdate}}})
  update('other','agent_message_chunk')
  update('gem','available_commands_update')
  reply({stopReason:'end_turn'},999)
  assert.equal(receipts.length,0)
  update('gem','agent_message_chunk')
  update('gem','agent_message_chunk')
  const id = frames[2].id
  reply({stopReason:'end_turn'})
  adapter.prompt(7,6,'more')
  reply({stopReason:'end_turn'},id)
  reply({stopReason:'max_tokens'})
  assert.deepEqual(receipts.map(r=>r.status),['working','completed','failed'])
})

test('Gemini rejects incompatible negotiation, invalid sessions and malformed lines', () => {
  for (const frame of [{jsonrpc:'1.0',result:{protocolVersion:1}},{result:{protocolVersion:2}},{error:{}}]) {
    const f = fixture('gemini')
    f.send({id:f.frames[0].id,...frame})
    assert.equal(f.adapter.state,'closed')
    assert.equal(f.frames.length,1)
  }
  const f = fixture('gemini')
  f.reply({protocolVersion:1})
  f.reply({sessionId:' '})
  assert.equal(f.adapter.state,'closed')
  const g = gemini()
  g.child.stdout.write('bad\n')
  assert.equal(g.receipts[0].status,'unknown')
  assert.throws(()=>g.adapter.prompt(7,7,'again'))
})

test('timeout freezes the prompt even if a matching response comes later', async () => {
  const f = fixture('gemini',{timeout:10})
  f.reply({protocolVersion:1})
  f.reply({sessionId:'gem'})
  f.adapter.prompt(7,8,'delayed')
  await new Promise(resolve=>setTimeout(resolve,30))
  f.reply({stopReason:'end_turn'})
  assert.deepEqual(f.receipts.map(r=>r.status),['unknown'])
  assert.equal(f.frames.length,3)
  assert.equal(f.adapter.state,'closed')
  f.adapter.close()
  assert.equal(f.child.killed,true)
})

const {parseWrap} = require('../transport')
const {realpathSync} = require('node:fs')

test('wrap passes argv verbatim and registers only its own process metadata', () => {
  const file = 'C:\\tools and apps\\cc.exe'
  const args = ['--model','ds alias','--settings','C:\\my settings\\a.json','','--','a&b','"quoted"','private']
  const argv = ['--name','墨.1','--',file,...args]
  const wrap = parseWrap(argv)
  argv.pop()
  assert.deepEqual(wrap.command,{file,args,shell:false})
  const frame = wrap.registrationFrame(process.cwd(),7,uuid)
  assert.equal(frame.name,'墨.1')
  assert.equal(frame.project,realpathSync(process.cwd()))
  assert.equal(frame.pid,process.pid)
  assert.equal(frame.sessionId,uuid)
  assert.equal(frame.generation,7)
  assert.ok(frame.startedAt > 0)
  assert.ok(frame.instance)
  assert.deepEqual(wrap.registrationFrame(process.cwd(),7,uuid),frame)
  assert.doesNotMatch(JSON.stringify(frame),/private|env|settings|tools and apps/)
})

test('wrap rejects retroactive adoption and malformed invocations', () => {
  for (const args of [[],['--pid','23'],['--name','agent','--'],['--name','agent','--pid','23','--','cc'],
    ['--name','../agent','--','cc'],['--name','agent','--',''],['--name','agent','--','cc',42],
    ['--name','agent','--','cc','bad\0arg']]) assert.throws(()=>parseWrap(args))
  const wrap = parseWrap(['--name','agent','--','unknown'])
  assert.deepEqual(wrap.command.args,[])
  assert.throws(()=>wrap.registrationFrame('.',7))
  assert.throws(()=>wrap.registrationFrame(process.cwd(),-1))
  assert.throws(()=>wrap.registrationFrame(process.cwd(),7,{pid:44}))
  assert.equal(wrap.registrationFrame(process.cwd(),7).sessionId,null)
})

test('takeover during a working receipt discards a deferred interrupt without throwing', () => {
  const f = codex()
  f.adapter.interrupt(7)
  f.reply({turn:{id:'one'}})
  f.receipts.push = ()=>f.lease.observe('input')
  assert.doesNotThrow(()=>f.send(turn('started')))
  assert.equal(f.frames.length,4)
  assert.equal(f.adapter.state,'revoked')
})

test('a generation cannot launch two writers or reuse a closed binding', () => {
  const lease = createLease(7)
  const f = fixture('claude',{lease})
  assert.throws(()=>fixture('claude',{lease}))
  f.adapter.close()
  assert.throws(()=>fixture('claude',{lease}))
  lease.observe('input')
  lease.handback(8,{state:'idle',approval:false,writerReleased:true})
  const g = fixture('claude',{lease,generation:9})
  assert.throws(()=>f.adapter.prompt(9,1,'stale'))
  assert.throws(()=>g.adapter.prompt(7,1,'stale'))
  g.adapter.prompt(9,1,'current')
  assert.equal(g.frames.length,1)
})
