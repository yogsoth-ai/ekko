'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {attachPanel}=require('../panel')
function harness(){
  const panel=new EventEmitter()
  const sent=[]
  panel.webview={postMessage(msg){sent.push(msg)},onDidReceiveMessage(cb){panel.on('message',cb)}}
  panel.onDidDispose=fn=>panel.on('dispose',fn)
  const room={root:'D:\\demo',dispatch(actor,req){
    if(req.type==='history')return {type:'history',messages:[]}
    if(req.type==='bogus')throw Error('bad operation')
    assert.equal(actor,'human')
  },state:()=>({type:'state',agents:[],messages:[]})}
  const sessions=['A','B'].map(id=>{
    const session=new EventEmitter()
    session.input=data=>session.keys.push(data)
    session.keys=[]
    session.snapshot=()=>id+' screen'
    session.resize=(x,y)=>session.size=[x,y]
    return {id,peer:{session,view:{restore(){session.embedded=false}}}}
  })
  room.member=id=>{
    const a=sessions.find(a=>a.id===id)
    if(!a)throw Error('gone')
    return a
  }
  const api={window:{}}
  const bridge=attachPanel(api,panel,room)
  return {send:async m=>bridge.handle(m),bridge,panel,sent,room,a:sessions[0].peer.session,b:sessions[1].peer.session}
}
test('embedded terminal follows one id, drops delayed keys and never stores output as chat',async()=>{
  const {send,panel,sent,a,b}=harness()
  await send({type:'openNative',id:'A',cols:99,rows:22})
  assert.equal(sent.at(-1).data,'A screen')
  a.emit('data','first output')
  assert.equal(sent.at(-1).data,'first output')
  await send({type:'nativeInput',id:'A',data:'draft'})
  await send({type:'openNative',id:'B',cols:100,rows:25})
  assert.equal(a.embedded,false)
  await send({type:'nativeInput',id:'A',data:'late'})
  await send({type:'nativeInput',id:'B',data:'new'})
  assert.deepEqual(a.keys,['draft'])
  assert.deepEqual(b.keys,['new'])
  a.emit('data','stale')
  assert.equal(sent.filter(m=>m.data==='stale').length,0)
  panel.emit('dispose')
  assert.equal(b.embedded,false)
  assert.equal(b.listenerCount('data'),0)
})
test('the owner receives history and data errors',async()=>{
  const {send,sent}=harness()
  await send({type:'ready'})
  await send({type:'history',before:1})
  assert.deepEqual(sent.map(m=>m.type),['state','history'])
  await send({type:'bogus'})
  assert.equal(sent.at(-1).message,'bad operation')
  await send({type:'drop',paths:['file:///D:/%E4%B8%AD%20x'],destination:'draft'})
  assert.equal(sent.at(-1).text,'"D:\\中 x"')
})

test('palette stays local',()=>{
  const one=harness()
  const two=harness()
  assert.equal(one.bridge.setPalette('accent'),true)
  assert.deepEqual(one.sent,[{type:'palette',key:'accent',revision:1}])
  assert.deepEqual(two.sent,[])
  assert.equal(one.bridge.setPalette('https://evil.example/a.css'),false)
  assert.equal(one.bridge.setPalette('file:///C:/a.css'),false)
  assert.equal(one.bridge.setPalette('custom'),false)
  assert.equal(one.bridge.setPalette(''),false)
  assert.deepEqual(one.sent,[{type:'palette',key:'accent',revision:1}])
  assert.equal(one.bridge.setPalette('rollback'),true)
  assert.equal(one.bridge.setPalette('base'),true)
  assert.deepEqual(one.sent,[
    {type:'palette',key:'accent',revision:1},
    {type:'palette',key:'rollback',revision:2},
    {type:'palette',key:'base',revision:3}
  ])
  assert.equal(two.bridge.setPalette('base'),true)
  assert.deepEqual(two.sent,[{type:'palette',key:'base',revision:1}])
  one.panel.emit('dispose')
  assert.equal(one.bridge.setPalette('accent'),false)
  assert.equal(one.sent.length,3)
  two.room.closed=true
  assert.equal(two.bridge.setPalette('accent'),false)
  assert.equal(two.sent.length,1)
})
