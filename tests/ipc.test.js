require('./home')
const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { workspaceKey, listen, call, windows } = require('../src/ipc')

test('the opened project defines scope across duplicate and empty windows', () => {
  const uri = fsPath => ({ scheme: 'file', fsPath })
  const folder = { workspaceFolders: [{ uri: uri(__dirname) }] }
  assert.equal(workspaceKey(folder, 'A'), workspaceKey(folder, 'B'))
  assert.notEqual(workspaceKey(folder, 'A'), workspaceKey({ workspaceFile: uri(__filename) }, 'A'))
  assert.notEqual(workspaceKey({}, 'A'), workspaceKey({}, 'B'))
  assert.equal(workspaceKey(folder, 'A'), workspaceKey({ workspaceFolders: [{ uri: uri(__dirname + '/.') }] }, 'C'))
})

test('a private window endpoint authenticates requests and disappears on dispose', async t => {
  const endpoint = { id: randomUUID(), key: randomUUID(), workspace: 'test' }
  const server = await listen(endpoint, request => {
    if (request.fail) throw Error('denied')
    return request.body
  })
  t.after(() => server.dispose())
  assert.deepEqual(windows().find(w => w.id === endpoint.id), endpoint)
  assert.equal(await call(endpoint, { body: 'multi\n行' }), 'multi\n行')
  await assert.rejects(call({ ...endpoint, key: randomUUID() }, {}))
  await assert.rejects(call(endpoint, { fail: true }), /denied/)
  server.dispose()
  assert(!windows().some(w => w.id === endpoint.id))
})
