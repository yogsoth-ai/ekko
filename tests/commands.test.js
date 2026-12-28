require('./home')
const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { listen } = require('../src/ipc')
const { run, usage } = require('../src/commands')
const { contributed } = require('../src/icons')

test('CLI scopes by caller, lists JSON-ready titles and checks names across types', async t => {
  const workspace = randomUUID()
  const tree = new Map([[process.ppid, { type: 'codex' }]])
  const self = { pid: process.ppid, title: 'PowerShell' }
  const edits = []
  for (const [key, rows] of [
    [workspace, [self]], [workspace, [{ pid: 9, title: 'Bob (pi)' }]],
    [randomUUID(), [{ pid: 8, title: 'Another (cc)' }]]
  ]) {
    const endpoint = { id: randomUUID(), key: randomUUID(), workspace: key }
    const server = await listen(endpoint, req => {
      if (req.action === 'owns') return rows.includes(self) && req.pids.includes(self.pid)
      if (req.action === 'snapshot') return rows
      if (req.action === 'icons') return ['openai', 'history']
      edits.push(req)
      return req.title ?? req.icon
    })
    t.after(() => server.dispose())
  }
  const invoke = (...args) => run(args, tree)
  assert.deepEqual(await invoke('--list'), ['Bob (pi)'])
  if (process.platform === 'win32') {
    process.env.EKKO_BASH_PID = '47'
    const detached = new Map([[47, { shell: true, parent: 48 }], [48, { type: 'pi' }]])
    self.pid = 48
    assert.deepEqual(await run(['--list'], detached), ['Bob (pi)'])
    self.pid = process.ppid
    delete process.env.EKKO_BASH_PID
  }
  await assert.rejects(invoke('--name', 'bob'), /already.*\["Bob \(pi\)"\]/s)
  for (const value of [' ', 'X\nY', 'Rin (pi)']) await assert.rejects(invoke('--name', value))
  assert.equal(edits.length, 0)
  assert.equal(await invoke('--name', 'Another'), 'Another (codex)')
  assert.equal(await invoke('--name', 'A 2,+'), 'A 2,+ (codex)')
  assert.deepEqual(await invoke('--icon', 'list'), ['openai', 'history'])
  assert.equal(await invoke('--icon', 'history'), 'history')
  assert(edits.every(r => r.pid === self.pid))
  assert.equal(await invoke('--help'), usage)
  for (const args of [['--list', 'x'], ['--icon'], ['--icon', '--list'], ['--name', 'A', 'B']]) {
    await assert.rejects(invoke(...args))
  }
})

test('a stale or conflicting window ID cannot route a command to another window', async t => {
  const tree = new Map([[process.ppid, { type: 'codex' }], [6, { type: 'pi' }]])
  const owner = { id: randomUUID(), key: randomUUID(), workspace: randomUUID() }
  const other = { id: randomUUID(), key: randomUUID(), workspace: randomUUID() }
  const actions = []
  for (const window of [owner, other]) {
    const server = await listen(window, request => {
      if (request.action === 'owns') return window === owner
      actions.push(request.action)
      if (request.action === 'snapshot') return [
        { pid: process.ppid, title: 'Rin (codex)' }, { pid: 6, title: 'Bob (pi)' }
      ]
    })
    t.after(() => server.dispose())
  }
  t.after(() => { delete process.env.EKKO_WINDOW_ID })
  for (const id of [randomUUID(), other.id]) {
    process.env.EKKO_WINDOW_ID = id
    for (const args of [['--list'], ['--name', 'A'], ['--icon', 'openai'], ['--send', 'hi', '--to', 'Bob']]) {
      await assert.rejects(run(args, tree), /window|terminal/i)
    }
  }
  assert.deepEqual(actions, [])
  process.env.EKKO_WINDOW_ID = owner.id
  assert.deepEqual(await run(['--list'], tree), ['Rin (codex)', 'Bob (pi)'])
})

test('contributed fonts deduplicate glyphs within a font and skip aliases', () => {
  const glyph = { default: { fontPath: 'pi.woff2', fontCharacter: '\\f163' } }
  const ext = { id: 'eamodio.gitlens', packageJSON: { contributes: { icons: {
    'gitlens-provider-pi': glyph, alias: glyph, history: { default: 'clock' }
  } } } }
  assert.deepEqual(contributed([ext]), ['gitlens-provider-pi'])
})
