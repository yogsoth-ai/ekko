const v = require('vscode')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')

const { EKKO_TEST: dir, EKKO_ROLE: role, EKKO_NODE: node } = process.env
const base = path.join(dir, role)
const read = f => fs.readFileSync(f, 'utf8')
const write = (f, s) => fs.writeFileSync(f, s)
async function wait(check) {
  for (let i = 0; i < 800; i++) {
    if (check()) return
    if (fs.existsSync(path.join(dir, 'failed'))) throw Error('Another window failed')
    await delay(100)
  }
  throw Error('Timeout: ' + check)
}

let count = 0
async function cli(args, ok = true) {
  const out = base + '-' + (++count)
  write(base + '-temp', JSON.stringify({ args, out }))
  fs.renameSync(base + '-temp', base + '-request')
  await wait(() => fs.existsSync(out))
  const result = JSON.parse(read(out))
  assert.equal(result.ok, ok, args[0] + ' ' + result.output)
  return result.output
}

async function sync(label) {
  write(base + label, 'ready')
  await wait(() => ['A', 'B', 'C'].every(r => fs.existsSync(path.join(dir, r + label))))
}

exports.run = async () => {
  const terminals = []
  try {
    await v.extensions.getExtension('lxxii-labs.ekko').activate()
    const name = role === 'A' ? 'Rin' : 'Bob'
    const target = v.window.createTerminal({ name: 'Agent', shellPath: node,
      shellArgs: [path.join(dir, '@openai/codex/bin/codex.js'), base] })
    const shell = v.window.createTerminal('Plain')
    terminals.push(target, shell)
    shell.show()
    await wait(() => v.window.activeTerminal === shell && fs.existsSync(base + '-inbox'))
    assert.equal(await cli(['--name', name]), name + ' (codex)')
    assert.equal(target.name, name + ' (codex)')
    await sync('named')
    const roster = JSON.parse(await cli(['--list'])).sort()
    assert.deepEqual(roster, role === 'C' ? ['Bob (codex)'] : ['Bob (codex)', 'Rin (codex)'])
    if (role === 'A') {
      assert.match(await cli(['--name', 'bOB'], false), /already in use.*Bob \(codex\)/s)
      assert.equal(target.name, 'Rin (codex)')
      const icons = JSON.parse(await cli(['--icon', 'list']))
      assert(icons.includes('openai'))
      assert.match(await cli(['--icon', 'unknown-ekko-icon'], false), /Unknown icon/)
      assert.equal(await cli(['--icon', 'openai']), 'openai')
      assert.equal(v.window.activeTerminal, shell)
      const stale = v.window.createTerminal('Gone (pi)')
      terminals.push(stale)
      await stale.processId
      assert.match(await cli(['--send', 'ignored', '--to', 'Bob', 'Gone'], false), /No live agent/)
      assert.match(await cli(['--send', 'Hi "Bob"\nD:\\My Files\\', '--to', 'Bob', 'Rin'], true), /Submitted to Bob/)
    } else if (role === 'C') {
      assert.match(await cli(['--send', 'ignored', '--to', 'Rin'], false), /not found/)
    }
    await sync('sent')
    // VS Code uses CR for pasted line breaks as well as Enter.
    const inbox = () => read(base + '-inbox').replace(/\r\n?/g, '\n')
    const frame = (from, body) => '\x1b[200~[Ekko from ' + from + ' (codex)]\n' + body + '\x1b[201~\n'
    const first = frame('Rin', 'Hi "Bob"\nD:\\My Files\\')
    await wait(() => role === 'C' || inbox().endsWith('\n'))
    assert.equal(inbox(), role === 'C' ? '' : first)
    await sync('checked')
    if (role !== 'C') await cli(['--send', role, '--to', 'Bob'])
    await sync('overlap')
    if (role === 'B') {
      const a = frame('Rin', 'A')
      const b = frame('Bob', 'B')
      await wait(() => inbox().length >= first.length + a.length + b.length)
      assert([first + a + b, first + b + a].includes(inbox()))
    } else assert.equal(inbox(), role === 'C' ? '' : first)
    write(base + '-result', 'passed')
  } catch (error) {
    write(base + '-result', error.stack)
    write(path.join(dir, 'failed'), role)
    throw error
  } finally {
    for (const t of terminals) t.dispose()
  }
}
