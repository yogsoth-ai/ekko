require('./home')
const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { listen } = require('../src/ipc')
const { run } = require('../src/commands')
const { submit } = require('../src/send')

test('preflight protects the whole batch and reports transport errors per recipient', async t => {
  const deliveries = []
  const endpoint = { id: randomUUID(), workspace: randomUUID(), key: randomUUID() }
  const tree = new Map([[process.ppid, { type: 'codex' }], [3, { type: 'pi' }], [4, { type: 'cc' }]])
  const server = await listen(endpoint, req => {
    if (req.action === 'owns') return true
    if (req.action === 'snapshot') return [
      { pid: process.ppid, title: 'Rin (codex)' }, { pid: 3, title: 'Bob (pi)' },
      { pid: 4, title: 'K (cc)' }, { pid: 5, title: 'Gone (cc)' }
    ]
    if (req.pid === 4) throw Error('closed')
    deliveries.push(req)
    return req.title
  })
  t.after(() => server.dispose())
  const send = (...args) => run(['--send', ...args], tree)
  for (const peer of ['Missing', 'Gone']) await assert.rejects(send('Hi', '--to', 'Bob', peer))
  await assert.rejects(send('Hi', '--to'))
  await assert.rejects(send('Hi', '-t', 'Bob'))
  await assert.rejects(send('\x1b[201~', '--to', 'Bob'))
  assert.deepEqual(deliveries, [])
  await assert.rejects(send('Hi\r\n"你好"', '--to', 'Bob', 'bOB', 'K'), /Bob.*K.*closed/s)
  assert.equal(deliveries.length, 1)
  assert.equal(deliveries[0].message, '[Ekko from Rin (codex)]\nHi\n"你好"')
})

test('serialize complete pastes and recheck the terminal before Enter', async () => {
  const sent = []
  const terminal = { name: 'Bob (pi)', sendText: (text, submit) => sent.push([text, submit]) }
  const tree = new Map([[process.pid, { type: 'pi' }]])
  const deliver = message => submit(terminal, {
    pid: process.pid, agentPid: process.pid, title: terminal.name, message
  }, async () => tree)
  await Promise.all([deliver('one'), deliver('two')])
  assert.deepEqual(sent, [
    ['\x1b[200~one\x1b[201~', false], ['', true],
    ['\x1b[200~two\x1b[201~', false], ['', true]
  ])
  terminal.sendText = (text, enter) => {
    assert(!enter)
    terminal.exitStatus = { code: 0 }
  }
  await assert.rejects(deliver('three'), /changed/)
  terminal.exitStatus = undefined
  tree.clear()
  await assert.rejects(deliver('four'), /live/)
})
