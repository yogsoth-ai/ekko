'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {setTimeout: delay} = require('node:timers/promises')
const {Session} = require('../session')

// A real ConPTY carrying a deterministic CLI. The composer only accepts Enter
// after painting the paste. Observe the byte stream independently of write acks.
function fixture(interrupt) {
  const input = process.stdin
  input.setRawMode(true)
  input.setEncoding('utf8')
  const paint = text => process.stdout.write('\x1b[2J\x1b[H' + text)
  const prompt = value => '──────────────\r\n❯ ' + value + '\r\n──────────────\r\n  ⏵⏵ bypass permissions on'
  let buffer = '', draft = '', ready = false, pastedAt, pastes = 0, early = 0, accepted = 0
  input.on('data', chunk => {
    buffer += chunk
    while (buffer.length) {
      if (buffer[0] === '\x1b' && interrupt && buffer.length === 1) {
        buffer = ''
        paint(prompt(''))
        continue
      }
      if (buffer[0] === '\r') {
        buffer = buffer.slice(1)
        if (!ready) early++
        else {
          accepted++
          paint('accepted=' + accepted + ' early=' + early +  ' pastes=' + pastes + ' delay=' + (Date.now() - pastedAt) +
            '\r\n✶ Working… (esc to interrupt)\r\n' + prompt(''))
        }
        continue
      }
      const end = buffer.indexOf('\x1b[201~')
      if (end < 0) return
      if (!buffer.startsWith('\x1b[200~')) throw Error('unexpected input')
      draft = buffer.slice(6, end)
      buffer = buffer.slice(end + 6)
      pastedAt = Date.now()
      pastes++
      if (interrupt) paint(prompt(draft.slice(0, 11)))
      setTimeout(() => {
        ready = true
        paint('early=' + early + ' pastes=' + pastes + '\r\n' + prompt(draft))
      }, 100)
    }
  })
  paint((interrupt ? '✶ Working… (esc to interrupt)\r\n' : '') + prompt(''))
}

for (const interrupt of [true, false]) test('Claude waits for a complete paste over ConPTY when ' + (interrupt ? 'interrupted' : 'idle'),
  {skip: process.platform !== 'win32', timeout: 15000}, async t => {
    const session = new Session('claude', {
      file: process.execPath, args: ['-e', '(' + fixture.toString() + ')(' + interrupt + ')'],
      cwd: process.cwd(), env: process.env, initialTask: interrupt ? 'previous assignment' : undefined,
    }, () => {})
    t.after(() => session.dispose())
    const receipts = []
    async function until(check) {
      const deadline = Date.now() + 6500
      while (!session.done && !check() && Date.now() < deadline) await delay(25)
      assert.ok(check(), JSON.stringify({state:session.driver.state, receipts, screen:session.snapshot().slice(-300)}))
    }
    await until(() => session.driver.state === (interrupt ? 'busy' : 'idle'))
    session.driver.deliver('PEER Sage', 'check seed 17', status => receipts.push(status))
    await until(() => receipts.includes('working'))
    t.diagnostic(session.snapshot().split('\r\n')[0])
    assert.match(session.snapshot(), /accepted=1 early=0 pastes=1/)
    assert.deepEqual(receipts, interrupt ? ['interrupting', 'submitted', 'working'] : ['submitted', 'working'])
  })
