'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {Session} = require('../session')
const {Room} = require('../room')
const {routePost} = require('../routing')

function fixture(t,state='idle') {
  t.mock.timers.enable({apis:['setTimeout']})
  const writes=[], logs=[]
  t.mock.method(console,'warn',value=>logs.push(JSON.parse(value)))
  const session=Object.assign(Object.create(Session.prototype), {
    cli:'codex', pid:123, lastFrame:state, changed(){}, send:m=>writes.push(m),
    driver:{state,end(){this.state='closing'}}, worker:{connected:false},
    screen:{dispose(){}},replies:{dispose(){}}
  })
  return {session,writes,logs}
}

test('timeout retains the session, retry waits for real exit and clears timer', t=>{
  const {session,writes,logs}=fixture(t)
  session.close()
  t.mock.timers.tick(3999)
  assert.equal(logs.length,0)
  t.mock.timers.tick(1)
  assert.equal(session.closeFailed,true)
  assert.ok(!session.done)
  assert.deepEqual(logs,[{event:'close_failed',cli:'codex',pid:123,action:'quit',timeoutMs:4000}])
  assert.deepEqual(writes.map(m=>m.data),['/exit\r'])
  session.retryClose()
  assert.equal(writes.length,2)
  session.finish('')
  t.mock.timers.tick(4001)
  assert.equal(logs.length,1)
  assert.throws(()=>session.retryClose())
})

test('blocked frame gets no keystrokes, failed close is excluded and force is owner only', t=>{
  const {session,writes}=fixture(t,'blocked')
  const peer={session,driver:session.driver}
  const room=Object.assign(Object.create(Room.prototype),{agents:new Map([
    ['a',{id:'a',name:'A',peer}],['b',{id:'b',name:'B',peer:{driver:{state:'idle'}}}]
  ])})
  const req={type:'forceClose',id:'a'}
  assert.throws(()=>room.dispatch('human',req))
  session.close()
  t.mock.timers.tick(4000)
  assert.equal(room.members()[0].state,'close_failed')
  assert.throws(()=>routePost({body:'@A hello'},room.members()),/unknown recipient/)
  assert.throws(()=>room.dispatch('b',req),/仅限/)
  assert.equal(writes.length,0)
  room.dispatch('human',req)
  assert.deepEqual(writes,[{type:'stop'}])
  assert.equal(room.members()[0].state,'closing')
  assert.throws(()=>room.dispatch('human',req))
  assert.ok(!session.done)
  session.finish('')
})
