'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {execFile}=require('node:child_process')
const {promisify}=require('node:util')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {Room}=require('../room')
const {listen,cleanStaleSocket}=require('../bridge')
const cli=path.resolve(__dirname,'../../skills/ekko-chat/scripts/ekko.cjs')
const {run,request}=require(cli)

test('a subprocess can start a peer, send, rename and close, never impersonate the owner',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ekko-bridge-'))
  fs.mkdirSync(path.join(root,'channel'))
  fs.writeFileSync(path.join(root,'channel','ekko.db'),'')
  const peers=[]
  const room=new Room(root,(a,env,changed,exit)=>{
    const received=[]
    const driver={state:'idle',deliver:(source,body,report)=>{received.push([source,body]);report('submitted')}}
    peers.push({env,received})
    return {driver,close:exit,dispose:exit,rename(){}}
  })
  const bridge=await listen(room)
  t.after(()=>{bridge.close();room.dispose();fs.rmSync(root,{recursive:true,force:true})})
  await assert.rejects(listen(room))
  const a=room.dispatch('human',{type:'new',name:'First',cli:'codex'})
  const env={...process.env,...peers[0].env,EKKO_PIPE:bridge.pipe}
  const call=async (...args)=>JSON.parse((await promisify(execFile)(process.execPath,[cli,...args],{env,windowsHide:true})).stdout)
  const b=await call('new','gemini','--name','Second','--prompt','test')
  assert.notEqual(a.id,b.id)
  assert.equal((await call('members')).members.length,2)
  await call('say','@Second 你好')
  room.dispatch('human',{type:'say',body:'@Second private'})
  const receiptReport=await call('receipts')
  assert.equal(receiptReport.counts.messages,1)
  assert.equal(receiptReport.counts.targets,1)
  assert.equal(JSON.stringify(receiptReport).includes('private'),false)
  peers[1].received.pop()
  await request({type:'say',actor:'human',role:'USER',name:'Pthahnix',body:'@Second test'},env)
  assert.deepEqual(peers[1].received,[['PEER First','@Second 你好'],['PEER First','@Second test']])
  assert.equal((await call('edit','Second','--name','Alt')).id,b.id)
  await assert.rejects(request({type:'release',id:b.id},env))
  await assert.rejects(run(['members'],{...env,EKKO_SESSION:'human'}))
  assert.equal((await call('close','Alt')).ok,true)
  await call('close','self')
  await assert.rejects(run(['members'],env))
})

test('cleanStaleSocket unlinks dead POSIX sockets and preserves live listeners', async () => {
  const {EventEmitter}=require('node:events')
  let unlinked=null
  const deadFs={existsSync:()=>true,unlinkSync(p){unlinked=p}}
  const deadConnect=()=>{const e=new EventEmitter();e.destroy=()=>{};setImmediate(()=>e.emit('error',Object.assign(new Error('ECONNREFUSED'),{code:'ECONNREFUSED'})));return e}
  assert.equal(await cleanStaleSocket('/tmp/ekko-dead.sock',{platform:'linux',fsImpl:deadFs,connect:deadConnect}),true)
  assert.equal(unlinked,'/tmp/ekko-dead.sock')

  const liveConnect=()=>{const e=new EventEmitter();e.destroy=()=>{};setImmediate(()=>e.emit('connect'));return e}
  await assert.rejects(()=>cleanStaleSocket('/tmp/ekko-live.sock',{platform:'linux',fsImpl:{existsSync:()=>true,unlinkSync(){throw new Error('must not unlink live socket')}},connect:liveConnect}),{code:'EADDRINUSE'})
})
