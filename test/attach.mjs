import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { promisify } from 'node:util'
import { pipeFor } from '../vscode/pipe.mjs'

const exec = promisify(execFile)
const cli = join(import.meta.dirname, '../bin/ekko.mjs')
const linux = { skip: process.platform !== 'linux' }

async function abandonedSocket(env, id, kind) {
  // Socket names also depend on HOME. Bind in the same isolated environment as the target.
  const orphan = [
    'import { createServer } from "node:net"',
    'import { ownerPipe, pipeFor } from "./vscode/pipe.mjs"',
    'const [id, kind] = process.argv.slice(1)',
    'const address = kind === "owner" ? ownerPipe(id) : pipeFor(id, id, kind)',
    'createServer().listen(address, () => process.kill(process.pid, "SIGKILL"))'
  ].join('\n')
  await assert.rejects(exec(process.execPath, ['--input-type=module', '-e', orphan, id, kind],
    { env, cwd: join(import.meta.dirname, '..') }), { signal: 'SIGKILL' })
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'Ekko attach '))
  const work = join(root, 'work')
  const sub = join(work, 'sub')
  mkdirSync(sub, { recursive: true })
  const env = { ...process.env, HOME: root, USERPROFILE: root, CODEX_HOME: join(root, '.codex'), PATH: root + delimiter + process.env.PATH }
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
  // A previous host was killed without a chance to unlink its Unix sockets.
  await abandonedSocket(env, id, 'owner')
  assert.equal(await session('attach'), id)
  assert.equal(await session('--attach', id), id)
  await assert.rejects(session('--send', 'loop', '--to', id.slice(0, 10)), /own session/i)
  const rows = (await ekko('--list')).split(/\r?\n/)
  assert.deepEqual(rows.slice(1), ['codex\t' + id + '\t(attached)'])
  const chat = async () => JSON.parse(await ekko('--chat', '--json'))
  assert.deepEqual((await chat()).agents.map(a => a.id), [id])
  assert.equal(await ekko('--chat', '@Codex 你好'), 'answer: [FROM=human | USERNAME=user | VIA=Ekko] @Codex 你好')
  assert.deepEqual((await chat()).messages.map(m => m.author), ['user', 'Codex · ' + id.slice(-8)])
  await assert.rejects(session('--chat', 'hello'), /other|其他/i)
  assert.equal(await call(me, sub)('--list'), rows.join('\n'))
  assert.ok(!(await call({}, sub)('--list')).includes(id))
  const text = '"test" $HOME & 你好\n--end'
  assert.equal(await ekko('--send', text, '--to', id.slice(0, 9)), 'answer: [FROM=cli | VIA=Ekko] ' + text)
  assert.equal((await chat()).messages.length, 2)
  assert.equal(await session('detach'), 'Detached ' + id)
  assert.deepEqual((await chat()).agents, [])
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

test('Claude settings install only per-invocation hooks and honor the explicit sandbox option', async t => {
  const { ekko } = fixture(t)
  const defaults = JSON.parse(readFileSync(await ekko('claude-settings'), 'utf8'))
  assert.equal(defaults.sandbox, undefined)
  const full = JSON.parse(readFileSync(await ekko('claude-settings', '--full-access'), 'utf8'))
  assert.equal(full.sandbox.enabled, false)
  assert.equal(full.crossSessionInbound, undefined)
  assert.equal(full.hooks.SessionStart[0].hooks[0].async, true)
  assert.equal(full.hooks.SessionEnd[0].hooks[0].type, 'command')
})

test('native Claude accepts Ekko turns only after attach and matches the right Stop event', async t => {
  const { call, ekko, env, work } = fixture(t)
  const id = randomUUID()
  const session = call({ CLAUDE_CODE_SESSION_ID: id })
  await assert.rejects(session('attach'), /claude-settings/)
  assert.ok(!(await ekko('--list')).includes(id))
  const settings = JSON.parse(readFileSync(await ekko('claude-settings', '--full-access'), 'utf8'))
  const address = pipeFor(id, id, 'test-inbox')
  const inbox = createServer()
  await once(inbox.listen(address), 'listening')
  const token = randomUUID()
  const hook = (name, extra = {}) => {
    const spec = settings.hooks[name][0].hooks[0]
    const proc = spawn(spec.command, spec.args, { cwd: work, env: { ...env,
      CLAUDE_CODE_SESSION_ID: id, CLAUDE_CODE_MESSAGING_SOCKET: address, CLAUDE_CODE_MESSAGING_TOKEN: token } })
    proc.stdin.end(JSON.stringify({ hook_event_name: name, session_id: id, cwd: work, ...extra }))
    return proc
  }
  const runHook = async (name, extra) => {
    const proc = hook(name, extra)
    const [code] = await once(proc, 'exit')
    assert.equal(code, 0)
  }
  if (process.platform === 'linux') await abandonedSocket(env, id, 'claude')
  const listener = hook('SessionStart')
  t.after(() => {
    listener.kill()
    inbox.close()
  })
  await delay(300)
  assert.ok(!(await ekko('--list')).includes(id))
  await assert.rejects(ekko('--send', 'too early', '--to', id), /Not running/)
  assert.equal(await session('attach'), id)
  assert.ok((await ekko('--list')).includes('cc\t' + id + '\t(attached)'))
  assert.deepEqual(JSON.parse(await ekko('--chat', '--json')).agents.map(a => a.id), [id])
  const receive = once(inbox, 'connection', { signal: AbortSignal.timeout(5000) })
  const sent = ekko('--chat', 'native test')
  const [peer] = await receive
  const frames = []
  for await (const line of createInterface({ input: peer })) frames.push(JSON.parse(line))
  assert.equal(frames[0].token, token)
  assert.equal(frames[1].message.content, '[FROM=human | USERNAME=user | VIA=Ekko] native test')
  await runHook('UserPromptSubmit', { prompt: frames[1].message.content, prompt_id: 'expected' })
  await runHook('Stop', { prompt_id: 'unrelated', last_assistant_message: 'wrong' })
  await runHook('Stop', { prompt_id: 'expected', last_assistant_message: 'correct' })
  assert.equal(await sent, 'correct')
  assert.deepEqual(JSON.parse(await ekko('--chat', '--json')).messages.map(m => m.body), ['native test', 'correct'])
  const next = once(inbox, 'connection', { signal: AbortSignal.timeout(5000) })
  const failed = assert.rejects(ekko('--send', 'error test', '--to', id), /API Error: 400 invalid payload/)
  const [second] = await next
  second.resume()
  await runHook('UserPromptSubmit', { prompt: '[FROM=cli | VIA=Ekko] error test', prompt_id: 'error' })
  await runHook('StopFailure', { prompt_id: 'error', error: 'unknown', last_assistant_message: 'API Error: 400 invalid payload' })
  await failed
  assert.equal(await session('detach'), 'Detached ' + id)
  assert.equal(listener.exitCode, null)
  await assert.rejects(ekko('--send', 'detached', '--to', id), /Not running/)
  assert.equal(await session('attach'), id)
  const ended = once(listener, 'exit', { signal: AbortSignal.timeout(4000) })
  await runHook('SessionEnd')
  await ended
  await delay(1700)
  assert.ok(!(await ekko('--list')).includes(id))
})
