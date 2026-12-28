const test = require('node:test')
const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { parse, processes, agent, caller, windowsTree } = require('../src/processes')
const { roster, recipients } = require('../src/roster')

const tree = parse(String.raw`
 10 1 powershell.exe
 11 10 node.exe "C:\Program Files\node.exe" "C:\X Y\@openai\codex\bin\codex.js"
 12 11 codex.exe
 13 12 pwsh.exe
 14 13 node.exe node.exe D:/cli/ekko.js
 20 1 /bin/bash
 21 20 /usr/bin/node /opt/pi-coding-agent/dist/bundle/cli.js
 22 21 bash
 30 1 /usr/bin/claude
 40 1 node.exe node.exe C:/@google/gemini-cli/bundle/gemini.js
 50 1 powershell.exe
 51 50 node.exe node.exe unrelated.js /@openai/codex/bin/codex.js
 60 1 /bin/bash
 61 60 pi
 62 60 claude
`)

test('selects the owning terminal above a tool shell, never a different tab', () => {
  const rows = [{ pid: 20 }, { pid: 10 }]
  assert.equal(caller(tree, rows, 14), rows[1])
  assert.equal(caller(tree, rows, 22), rows[0])
  assert.throws(() => caller(tree, rows, 30), /calling terminal/)
  assert.throws(() => caller(tree, rows.concat(rows), 13), /calling terminal/)
})

test('identifies four live harnesses and rejects a stale or ambiguous shell', () => {
  assert.deepEqual(agent(tree, 10), { type: 'codex', pid: 11 })
  assert.deepEqual(agent(tree, 20), { type: 'pi', pid: 21 })
  assert.deepEqual(agent(tree, 30), { type: 'cc', pid: 30 })
  assert.deepEqual(agent(tree, 40), { type: 'gemini', pid: 40 })
  for (const pid of [50, 60, 70]) assert.equal(agent(tree, pid), undefined)
})

test('real process table includes this process and parent', async () => {
  const tree = await processes()
  assert.equal(tree.get(process.pid).parent, process.ppid)
})

test('Windows falls back to CIM if the VS Code process library is unavailable', {
  skip: process.platform !== 'win32'
}, async t => {
  const fs = require('node:fs')
  const path = require('node:path')
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ekko-vscode-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const lib = path.join(temp, 'Programs/Microsoft VS Code/resources/app/node_modules.asar.unpacked',
    '@vscode/windows-process-tree/build/Release/windows_process_tree.node')
  fs.mkdirSync(path.dirname(lib), { recursive: true })
  fs.writeFileSync(lib, '')
  const { stdout } = await promisify(execFile)(process.execPath, ['-e',
    "require('./src/processes').processes().then(tree => console.log(tree.get(process.pid).parent))"
  ], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, LOCALAPPDATA: temp, ProgramFiles: temp } })
  assert.equal(Number(stdout), process.pid)
})

test('native Windows rows identify the executable without parsing user prompt lines', () => {
  const rows = [
    { pid: 10, ppid: 2, name: 'powershell.exe' },
    { pid: 11, ppid: 10, name: 'node.exe', commandLine: 'node.exe "D:/pi-coding-agent/dist/bundle/cli.js"\n12 10 claude.exe' }
  ]
  const tree = windowsTree(rows)
  assert.deepEqual(agent(tree, 10), { pid: 11, type: 'pi' })
  assert.equal(tree.size, 2)
})

test('only exact JSON suffixes qualify, with bare case-insensitive unique addresses', () => {
  const titles = ['Bob (pi)', 'Rin.2 (codex)', 'cc', 'x (claude)', 'Plain', '(pi)', 'z (pi) extra',
    'Beta 7 (gemini)', 'A,+ (cc)', 'x  (pi)']
  const rows = roster(titles.map(title => ({ title })))
  assert.deepEqual(rows.map(r => r.name), ['Bob', 'Rin.2', 'Beta 7', 'A,+'])
  assert.deepEqual(recipients(rows, ['bob', 'BOB', 'A,+']), [rows[0], rows[3]])
  assert.throws(() => recipients(rows, ['Bob', 'Missing']), /Missing/)
  assert.throws(() => recipients([...rows, { name: 'bob', type: 'cc' }], ['BoB']), /Ambiguous/)
})
