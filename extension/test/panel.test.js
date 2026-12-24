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
  room.history=new EventEmitter()
  const bridge=attachPanel(api,panel,room)
  return {send:async m=>bridge.handle(m),refresh:bridge.refresh,bridge,panel,sent,room,a:sessions[0].peer.session,b:sessions[1].peer.session}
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
test('refresh coalesces loaded receipts outside the latest 60 without appending unseen rows',async()=>{
  const {send,refresh,sent,room,panel}=harness()
  const row=(id,status='pending')=>({id,deliveries:[{name:'A',status}]})
  const recent=Array.from({length:60},(_,i)=>row(i+4))
  room.state=()=>({type:'state',messages:recent.slice()})
  room.dispatch=(actor,req)=>{
    assert.equal(actor,'human')
    assert.equal(req.type,'history')
    return {type:'history',messages:[row(2),row(3)]}
  }
  room.history.byIds=(actor,ids)=>{
    assert.equal(actor,'human')
    return ids.slice().sort((a,b)=>a-b).map(id=>row(id,'failed'))
  }
  await send({type:'ready'})
  await send({type:'history',before:4})
  for(const id of [1,3,2,3,4]) room.history.emit('receipt',id)
  await refresh()
  assert.deepEqual(sent.at(-1).messages,[row(2,'failed'),row(3,'failed'),...recent])
  await refresh()
  assert.deepEqual(sent.at(-1).messages,recent)
  recent.shift()
  recent.push(row(64))
  room.history.emit('receipt',4)
  await refresh()
  assert.deepEqual(sent.at(-1).messages,[row(4,'failed'),...recent])
  room.history.emit('receipt',2)
  await send({type:'ready'})
  assert.deepEqual(sent.at(-1).messages,recent)
  panel.emit('dispose')
  assert.equal(room.history.listenerCount('receipt'),0)
})

test('only accepted pages get updates and a dropped receipt is retried on refresh',async()=>{
  const {send,refresh,sent,room,panel}=harness()
  room.state=()=>({type:'state',messages:[{id:3}]})
  room.dispatch=()=>({type:'history',messages:[{id:2}]})
  room.history.byIds=()=>[{id:2}]
  await send({type:'ready'})
  const post=panel.webview.postMessage
  panel.webview.postMessage=async()=>false
  await send({type:'history',before:3})
  panel.webview.postMessage=post
  room.history.emit('receipt',2)
  await refresh()
  assert.deepEqual(sent.at(-1).messages,[{id:3}])
  await send({type:'history',before:3})
  room.history.emit('receipt',2)
  panel.webview.postMessage=async()=>false
  await refresh()
  panel.webview.postMessage=post
  await refresh()
  assert.deepEqual(sent.at(-1).messages,[{id:2},{id:3}])
})

test('a receipt during page delivery is caught up after acceptance, never before',async()=>{
  const {send,refresh,sent,room,panel}=harness()
  room.state=()=>({type:'state',messages:[{id:3}]})
  room.dispatch=()=>({type:'history',messages:[{id:2}]})
  room.history.byIds=()=>[{id:2,status:'failed'}]
  await send({type:'ready'})
  const post=panel.webview.postMessage
  let accept
  panel.webview.postMessage=page=>page.type==='history'
    ? new Promise(resolve=>{accept=resolve}) : post(page)
  const pending=send({type:'history',before:3})
  room.history.emit('receipt',2)
  await refresh()
  assert.deepEqual(sent.at(-1).messages,[{id:3}])
  accept(true)
  await pending
  assert.deepEqual(sent.at(-1).messages,[{id:2,status:'failed'},{id:3}])
  const stale=send({type:'history',before:3})
  await send({type:'ready'})
  accept(true)
  await stale
  room.history.emit('receipt',2)
  await refresh()
  assert.deepEqual(sent.at(-1).messages,[{id:3}])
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
