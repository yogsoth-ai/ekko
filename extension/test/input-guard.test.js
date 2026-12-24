'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {Driver,classify} = require('../driver')

function fixture(cli='codex',initialTask) {
  const writes=[]
  const d=new Driver(cli,s=>writes.push(s),()=>{},{initialTask})
  const paint=text=>d.screen(classify(cli,text),text)
  const send=()=>d.deliver('PEER A','check',()=>{})
  return {d,writes,paint,send}
}

test('a stale idle, busy redraw and second display cannot bypass handback',()=>{
  const {d,writes,paint,send}=fixture()
  d.screen('idle')
  d.input('secret')
  d.screen('idle')
  assert.equal(d.state,'input_guard')
  assert.doesNotMatch(d.detail,/secret/)
  d.release()
  send()
  d.screen('busy')
  send()
  paint('› secret')
  send()
  d.input('x')
  d.screen('idle')
  send()
  assert.equal(d.state,'input_guard')
  assert.deepEqual(writes,['secret','x'])
  d.input('\x15')
  paint('› remaining')
  send()
  paint('› Ask Codex to do anything')
  assert.equal(d.state,'idle')
  assert.deepEqual(writes,['secret','x','\x15'])
})

test('a trust dialog painted after the first key never takes over the initial task',()=>{
  const {d,paint,send,writes}=fixture('claude','launch')
  d.input('\r')
  paint('Trust this folder?\n Yes, I trust this folder\n enter to confirm')
  d.input('\r')
  send()
  assert.equal(d.state,'input_guard')
  d.screen('busy')
  assert.equal(d.state,'busy')
  assert.equal(d.lastTask,'launch')
  assert.deepEqual(writes,['\r','\r'])
})
