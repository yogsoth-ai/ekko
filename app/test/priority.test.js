'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {markers, deletion} = require('../media/priority')
test('priority keeps inline offsets and excludes quoted code', () => {
  const text = '中**<A>****<霜-2>** `**<B>**`\n~~~\n**<C>**\n~~~'
  assert.deepEqual(markers(text), [{start:1,end:8,name:'A'},{start:8,end:17,name:'霜-2'}])
})
test('one key deletes one priority tag, including from inside it', () => {
  const text = 'a**<X>**b'
  for (const [key,pos] of [['Backspace',8],['Delete',1],['Delete',5]]) {
    assert.deepEqual(deletion(text,pos,key),{name:'X',start:1,end:8})
  }
  assert.equal(deletion(text,8,'Delete'),undefined)
  assert.equal(deletion(text,1,'Backspace'),undefined)
})
