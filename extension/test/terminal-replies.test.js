'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {TerminalReplies} = require('../terminal-replies')

test('discard only terminal responses at every split, including ST across chunks', () => {
  for (const seq of ['[0n','[?2026;2$y','[I','[O','[1;4R','[?1;2c','[>0;10;1c','[?1u',
    'P>|xterm.js(5.5.0)\x1b\\',']11;rgb:0000/abcd/FFFF\x07',']4;7;rgb:12/34/56\x1b\\']) {
    const response = '\x1b' + seq
    for (let i=0;i<=response.length;i++) {
      let keys = ''
      const filter = new TerminalReplies(s=>keys+=s)
      filter.push('人'+response.slice(0,i))
      filter.push(response.slice(i)+'\x1b[0n\x1b[A键')
      assert.equal(keys,'人\x1b[A键',seq+' at '+i)
    }
  }
})

test('bracketed paste and unrecognized sequences remain literal', () => {
  let keys = ''
  const filter = new TerminalReplies(s=>keys+=s)
  const data = '\x1b[200~text\x1b[0n\x1b[201~\x1b[3~\x1b[9n\x1b]11;?\x07'
  for (const c of data+'\x1b[0n') filter.push(c)
  assert.equal(keys,data)
})

test('isolated Escape flushes once, disposal cancels pending input', t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const keys = []
  const filter = new TerminalReplies(s=>keys.push(s))
  filter.push('\x1b')
  assert.deepEqual(keys,[])
  t.mock.timers.tick(50)
  filter.push('\x1b[')
  filter.dispose()
  t.mock.timers.tick(100)
  assert.deepEqual(keys,['\x1b'])
})
