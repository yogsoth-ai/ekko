import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const cli = join(import.meta.dirname, '../bin/ekko.mjs')
const linux = { skip: process.platform !== 'linux' }

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'Ekko attach '))
  const work = join(root, 'work')
  const sub = join(work, 'sub')
  mkdirSync(sub, { recursive: true })
  const env = { ...process.env, HOME: root, CODEX_HOME: join(root, '.codex'), PATH: root + ':' + process.env.PATH }
  for (const k of ['EKKO_WORKSPACE_ID', 'EKKO_BRIDGE', 'EKKO_SESSION_ID', 'CODEX_THREAD_ID',
    'CODEX_SESSION_ID', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN']) delete env[k]
  const call = (extra = {}, cwd = work) => async (...args) =>
    (await exec(process.execPath, [cli, ...args], { env: { ...env, ...extra }, cwd, timeout: 10000 })).stdout.trim()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, work, sub, call, env, ekko: call() }
}

test('match only the new queued Codex user turn, even with a simultaneous manual reply', async t => {
  const { work } = fixture(t)
  const { follow, codexReply } = await import('../vscode/existing.mjs')
  const file = join(work, 'current.jsonl')
  const id = randomUUID()
  const submit = (turn_id, text) => ({
    type: 'item_completed', thread_id: id, turn_id, item: { type: 'UserMessage', content: [{ type: 'text', text }] }
  })
  const done = (turn_id, last_agent_message) => ({ type: 'task_complete', turn_id, last_agent_message })
  function append(...events) {
    for (const payload of events) appendFileSync(file, JSON.stringify({ type: 'event_msg', payload }) + '\n')
  }
  const prompt = '[Ekko] 你好'
  append(submit('old', prompt), done('old', 'old'))
  const send = () => append(submit('mine', prompt), submit('manual', 'unrelated'),
    done('manual', 'manual'), done('mine', '收到'))
  assert.equal(await follow(file, send, codexReply(id, prompt), AbortSignal.timeout(2000)), '收到')
  const interrupt = () => append(submit('mine', prompt), { type: 'turn_aborted', turn_id: 'mine' })
  await assert.rejects(follow(file, interrupt, codexReply(id, prompt), AbortSignal.timeout(2000)), /interrupt/i)
})

test('a native Codex self-attaches once, sends through its own queue and survives detach', linux, async t => {
  const { env, ekko, call, root, work, sub } = fixture(t)
  const id = randomUUID()
  const me = { CODEX_THREAD_ID: id }
  const session = call(me)
  await assert.rejects(ekko('attach'), /inside|from.*session/i)
  await assert.rejects(session('--attach', randomUUID()), /current|own/i)
  await assert.rejects(session('attach'), /no running|not running|inactive/i)
  const locks = join(env.CODEX_HOME, 'thread-writer-locks')
  const sessions = join(env.CODEX_HOME, 'sessions/2027/01/01')
  for (const dir of [locks, sessions]) mkdirSync(dir, { recursive: true })
  const file = join(sessions, 'rollout-test-' + id + '.jsonl')
  writeFileSync(file, JSON.stringify({ type: 'session_meta', payload: { id, cwd: work } }) + '\n')
  const lock = spawn('flock', ['-n', join(locks, id + '.lock'), 'node', '-e',
    'console.log("ready"); process.stdin.resume()'], { env })
  t.after(() => lock.stdin.end())
  await once(lock.stdout, 'data')
  // Stand in only for the installed Codex queue, preserving its argv and JSONL boundary.
  writeFileSync(join(root, 'codex'), [
    '#!/usr/bin/env node',
    'const args = process.argv.slice(2)',
    'const id = ' + JSON.stringify(id),
    'if (args.slice(0, 4).join("|") !== "queue|--thread|" + id + "|--message" || args.length !== 5) process.exit(2)',
    'const event = payload => require("node:fs").appendFileSync(' + JSON.stringify(file) + ', JSON.stringify({type:"event_msg",payload})+"\\n")',
    'event({type:"item_completed", thread_id:id,turn_id:"one", item:{type:"UserMessage",content:[{type:"text",text:args[4]}]}})',
    'event({type:"task_complete",turn_id:"one",last_agent_message:"answer: "+args[4]})'
  ].join('\n'), { mode: 0o700 })
  assert.equal(await session('attach'), id)
  assert.equal(await session('--attach', id), id)
  const rows = (await ekko('--list')).split(/\r?\n/)
  assert.deepEqual(rows.slice(1), ['codex\t' + id + '\t(attached)'])
  assert.equal(await call(me, sub)('--list'), rows.join('\n'))
  assert.ok(!(await call({}, sub)('--list')).includes(id))
  const text = '"test" $HOME & 你好\n--end'
  assert.equal(await ekko('--send', text, '--to', id.slice(0, 9)), 'answer: [Ekko] ' + text)
  assert.equal(await session('detach'), 'Detached ' + id)
  await assert.rejects(ekko('--send', 'should not queue', '--to', id), /Not running/)
  assert.equal(lock.exitCode, null)
  await session('attach')
  assert.equal(await ekko('--close', id), 'Detached ' + id)
  assert.equal(lock.exitCode, null)
  await session('attach')
  lock.stdin.end()
  await once(lock, 'exit')
  await delay(1800)
  assert.ok(!(await ekko('--list')).includes(id))
})
