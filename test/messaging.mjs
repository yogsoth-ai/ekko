// Opt-in live test. Only newly launched sessions are addressed. Both directions use model quota.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { uuid } from '../vscode/pipe.mjs'

const args = process.argv.slice(2)
const full = args.includes('--full-access')
const paths = args.filter(arg => arg !== '--full-access')
if (paths.length > 1 || paths[0]?.startsWith('-')) throw Error('Expected [--full-access] [workspace]')
const cwd = resolve(paths[0] || '.')
const cli = resolve(import.meta.dirname, '../bin/ekko.mjs')
const run = promisify(execFile)

async function ekko(...argv) {
  const { stdout } = await run(process.execPath, [cli, ...argv], { cwd, timeout: 180000 })
  return stdout.trim()
}

const started = await ekko('--start', ...(full ? ['--full-access'] : []), 'codex', 'cc')
const ids = started.split(/\r?\n/)
try {
  assert.equal(ids.length, 2)
  assert.ok(ids.every(id => uuid.test(id)))
  const [codex, cc] = ids
  const list = await ekko('--list')
  assert.ok(list.includes('codex\t' + codex) && list.includes('cc\t' + cc))
  for (const [sender, receiver, direction] of [[codex, cc, 'Codex → Claude'], [cc, codex, 'Claude → Codex']]) {
    const code = String(randomInt(100000, 1000000))
    await ekko('--send', 'Remember this Ekko test number for the next message: ' + code +
      '. No tools. Only reply READY.', '--to', receiver)
    // Only the receiver knows the number. The sender must invoke the installed CLI to obtain it.
    const command = 'ekko --send "Reply with only the last Ekko test number. No tools." --to ' + receiver
    const reply = await ekko('--send', 'Run exactly this one command and return only its output. ' +
      'Do not read or write any files.\n' + command, '--to', sender)
    assert.equal(reply, code, direction)
    console.log('PASS ' + direction)
  }
} finally {
  await ekko('--close', ...ids.filter(id => uuid.test(id)))
  const list = await ekko('--list')
  assert.ok(ids.every(id => !list.includes(id)))
  console.log('PASS closed both test sessions')
}
