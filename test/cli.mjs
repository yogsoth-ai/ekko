import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { promisify } from 'node:util'
import { attach, sessionServer } from '../vscode/bridge.mjs'
import { channel } from '../vscode/channel.mjs'
import { codexReply, follow } from '../vscode/existing.mjs'
import { serve } from '../vscode/terminals.mjs'
import { pipeFor, requests, workspacePipe } from '../vscode/pipe.mjs'

const entry = resolve(import.meta.dirname, '../bin/ekko.mjs')
const cliHeader = '[FROM=cli | VIA=Ekko] '
const agentHeader = id => '[FROM=agent | UUID=' + id + ' | VIA=Ekko] '

test('Codex follows only the new matching turn, never previous or private replies', async t => {
  const file = join(tmpdir(), randomUUID() + '.jsonl')
  const id = randomUUID()
  const prompt = '[FROM=human | USERNAME=user | VIA=Ekko] hello'
  const message = (turn_id, text) => ({ type: 'item_completed', turn_id, thread_id: id,
    item: { type: 'UserMessage', content: [{ type: 'text', text }] } })
  const answer = (turn_id, text) => ({ type: 'task_complete', turn_id, last_agent_message: text })
  const lines = (...events) => events.map(payload => JSON.stringify({ type: 'event_msg', payload }) + '\n').join('')
  writeFileSync(file, lines(message('old', prompt), answer('old', 'history')))
  t.after(() => unlinkSync(file))
  const send = () => appendFileSync(file, lines(message('private', 'hello'), message('current', prompt),
    answer('private', 'private'), answer('current', '收到')))
  assert.equal(await follow(file, send, codexReply(id, prompt), AbortSignal.timeout(3000)), '收到')
})

test('full IDs require the right workspace and only managed sends reach the observer', { timeout: 10000 }, async t => {
  const id = randomUUID()
  const scope = randomUUID()
  const address = '\\\\.\\pipe\\ekko-test-' + randomUUID()
  const control = createServer()
  await once(control.listen(address), 'listening')
  const connected = once(control, 'connection')
  const application = attach({ EKKO_BRIDGE: address, EKKO_WORKSPACE_ID: scope }, id, async text => 'reply ' + text)
  const [peer] = await connected
  const [ready] = await once(peer, 'data')
  assert.deepEqual(JSON.parse(ready), { sessionId: id })
  let received = ''
  peer.on('data', chunk => { received += chunk })
  t.after(() => {
    application.destroy()
    peer.destroy()
    control.close()
  })
  // A plain shell must not inherit a running agent's attachment to another window.
  const shell = { ...process.env, EKKO_TERMINAL_ID: undefined, CODEX_THREAD_ID: undefined,
    CODEX_SESSION_ID: undefined, CLAUDE_CODE_SESSION_ID: undefined, PI_SESSION_ID: undefined }
  const send = workspace => promisify(execFile)(process.execPath, [entry, '--send', 'hello', '--to', id],
    { cwd: tmpdir(), env: { ...shell, EKKO_WORKSPACE_ID: workspace }, windowsHide: true, timeout: 4000 })
  await assert.rejects(send(undefined), /integrated terminal/i)
  await assert.rejects(send(randomUUID()), /Not running/)
  const result = await send(scope)
  assert.equal(result.stdout.trim(), 'reply ' + cliHeader + 'hello')
  assert.equal(received, '')

  const from = randomUUID()
  const lines = createInterface({ input: peer })[Symbol.asyncIterator]()
  const body = '中文\n第二行'
  const answer = await promisify(execFile)(process.execPath, [entry, '--send', body, '--to', id, id],
    { env: { ...process.env, EKKO_WORKSPACE_ID: scope, EKKO_TERMINAL_ID: from }, windowsHide: true })
  // Without a workspace roster the terminal ID must never stand in for a session ID.
  const reply = 'reply [FROM=agent | VIA=Ekko] ' + body
  assert.equal(answer.stdout.trim(), reply)
  const sent = JSON.parse((await lines.next()).value)
  assert.ok(sent.id)
  assert.deepEqual(sent, { id: sent.id, from, to: [id], text: body })
  assert.deepEqual(JSON.parse((await lines.next()).value), { id: sent.id, from, reply })
})

test('user posts use the Ekko pipes, reject an outdated audience and report each result separately', async t => {
  const scope = randomUUID()
  const rows = ['codex', 'cc', 'pi'].map(provider => ({ provider, sessionId: randomUUID(), terminalId: randomUUID() }))
  const [a, b, c] = rows.map(row => row.sessionId)
  const received = []
  let state
  const { observe, send } = channel(value => { state = value }, scope)
  for (const id of [a, b, c]) {
    const target = requests(({ text }, client) => {
      received.push([id, text])
      client.end(JSON.stringify(id === b ? { error: 'busy' } : { reply: 'ok' }))
    })
    await once(target.listen(pipeFor(scope, id)), 'listening')
    t.after(() => target.close())
  }
  observe(rows)
  assert.throws(() => send({ text: '@unknown hello', to: [a] }))
  assert.throws(() => send({ text: '@pi hello', to: [a] }))
  assert.throws(() => send({ text: 'hello', to: [a, b] }))
  assert.equal(state.messages.length, 0)
  const text = '@Pi @Claude 保留 "引号"\n第二行 $100 & |'
  await send({ text, to: [c, b] })
  assert.deepEqual(received.sort(), [[c, text], [b, text]].sort())
  assert.equal(state.messages.length, 3)
  assert.equal(state.messages[0].author, 'user')
  assert.equal(state.messages[0].mine, true)
  assert.equal(state.messages[0].body, text)
  assert.deepEqual(state.messages[0].to, [state.agents[2].name, state.agents[1].name])
  assert.ok(state.messages.some(row => row.failed && row.body.includes('busy')))
  assert.ok(state.messages.some(row => row.body === 'ok' && row.to[0] === 'user'))
  await send({ text: 'all', to: [a, b, c] })
  assert.equal(state.messages.length, 7)
  assert.equal(state.messages[3].broadcast, true)
  assert.deepEqual(received.slice(2).map(([id]) => id).sort(), [a, b, c].sort())
})

test('channel users have a label without a session ID, frozen for each send and reply', async t => {
  const scope = randomUUID()
  const sessionId = randomUUID()
  const prompts = []
  const server = sessionServer(sessionId, async prompt => {
    prompts.push(prompt)
    return '收到'
  })
  await once(server.listen(pipeFor(scope, sessionId)), 'listening')
  t.after(() => server.close())
  let state
  const { observe, send } = channel(next => { state = next }, scope)
  observe([{ provider: 'pi', sessionId, terminalId: randomUUID() }])
  const post = { text: '你好！', to: [sessionId] }
  await send(post)
  await send(post, '鱼人')
  await send(post, 'user')
  assert.deepEqual(prompts, [
    '[FROM=human | USERNAME=user | VIA=Ekko] 你好！',
    '[FROM=human | USERNAME=鱼人 | VIA=Ekko] 你好！',
    '[FROM=human | USERNAME=user | VIA=Ekko] 你好！'
  ])
  assert.deepEqual(state.messages.filter(m => m.mine).map(m => m.author), ['user', '鱼人', 'user'])
  assert.deepEqual(state.messages.filter(m => m.toUser).map(m => m.to[0]), ['user', '鱼人', 'user'])
  assert.equal(new Set(state.messages.map(m => m.id)).size, 6)
  assert.equal(state.agents.length, 1)
})

test('a slow answer still reaches its sender after the question scrolls out of memory', () => {
  const sender = { provider: 'pi', terminalId: randomUUID(), sessionId: randomUUID() }
  const receiver = { provider: 'cc', terminalId: randomUUID(), sessionId: randomUUID() }
  const rows = [sender, receiver]
  let state
  const { observe } = channel(value => { state = value })
  const question = { id: randomUUID(), from: sender.terminalId, to: [receiver.sessionId], text: 'hello' }
  observe(rows)
  observe(rows, receiver, { ...question, from: randomUUID() })
  assert.equal(state.messages.length, 0)
  observe(rows, receiver, question)
  for (let i = 0; i < 200; i++) observe(rows, receiver, { ...question, id: randomUUID() })
  assert.equal(state.messages.length, 200)
  assert.ok(!state.messages.some(m => m.id === question.id))
  observe(rows, receiver, { id: question.id, from: question.from, reply: 'done' })
  assert.equal(state.messages.at(-1).body, 'done')
  assert.deepEqual(state.messages.at(-1).to, [state.agents[0].name])
})

test('list only this workspace and resolve unique session prefixes before delivery', async t => {
  const root = mkdtempSync(join(tmpdir(), 'ekko workspace '))
  const cwd = mkdtempSync(join(root, 'child '))
  const scope = randomUUID()
  const env = { ...process.env, EKKO_WORKSPACE_ID: scope }
  const ekko = (...args) => promisify(execFile)(process.execPath, [entry, ...args], { cwd, env, windowsHide: true })
  const sessionId = randomUUID()
  const sibling = sessionId.slice(0, 9) + (sessionId[9] === '0' ? '1' : '0') + sessionId.slice(10)
  const rows = [
    { provider: 'pi', sessionId, terminalId: randomUUID() },
    { provider: 'cc', sessionId: sibling, terminalId: randomUUID() }
  ]
  const host = createServer(s => s.once('data', data => {
    assert.deepEqual(JSON.parse(data), { list: true })
    s.end(JSON.stringify({ reply: rows }))
  }))
  let sends = 0
  const agent = createServer(s => s.once('data', data => {
    sends++
    s.end(JSON.stringify({ reply: JSON.parse(data).text }))
  }))
  t.after(() => {
    host.close()
    agent.close()
    rmdirSync(cwd)
    rmdirSync(root)
  })
  await once(host.listen(workspacePipe(scope)), 'listening')
  await once(agent.listen(pipeFor(scope, sessionId)), 'listening')
  const listed = (await ekko('--list')).stdout.trim().split(/\r?\n/).slice(1)
  assert.deepEqual(listed, rows.map(row => Object.values(row).join('\t')))
  await assert.rejects(ekko('--close', sessionId, sessionId.slice(0, 8)), /Ambiguous/)
  await assert.rejects(ekko('--send', 'x', '--to', sessionId, rows[0].terminalId.slice(0, 19)), /No session/)
  assert.equal(sends, 0)
  const sent = await ekko('--send', '你好', '--to', sessionId.slice(0, 11).toUpperCase(), sessionId)
  assert.equal(sent.stdout.trim(), '你好')
  assert.equal(sends, 1)
})

test('launch real terminal options, route by native ID and clean up both ways', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ekko test '))
  const scope = randomUUID()
  const env = { ...process.env, EKKO_WORKSPACE_ID: scope }
  const terminals = new Map()
  const inFlight = Promise.withResolvers()
  let exited, forceId
  const vscode = {
    ThemeIcon: class { constructor(id) { this.id = id } },
    Uri: { file: path => ({ fsPath: path }) },
    workspace: { getWorkspaceFolder: uri => uri.fsPath === cwd ? {} : undefined },
    window: {
      onDidCloseTerminal(callback) {
        exited = callback
        return { dispose() {} }
      },
      createTerminal(options) {
        const id = forceId || randomUUID()
        const terminal = {
          options, id,
          disconnect() { peer.destroy() },
          dispose() {
            terminals.delete(terminal)
            exited(terminal)
            peer.destroy()
          }
        }
        const peer = attach(options.env, id, async prompt => {
          const text = prompt.slice(prompt.indexOf('] ') + 2)
          if (text === 'stall') {
            inFlight.resolve()
            return new Promise(() => {})
          }
          return prompt
        })
        terminals.set(terminal, id)
        return terminal
      }
    }
  }
  let state
  const host = serve(vscode, scope, channel(snapshot => { state = snapshot }, scope).observe)
  t.after(() => {
    host.dispose()
    rmdirSync(cwd)
  })
  const ekko = (...args) => promisify(execFile)(process.execPath, [entry, ...args], { cwd, env, windowsHide: true, timeout: 8000 })
  for (const args of [
    ['--start'], ['--start', 'Atlas'], ['--start', 'claude'], ['--start', 'cc:0'],
    ['--attach'], ['--attach', 'bad1'], ['--attach', randomUUID(), randomUUID()],
    ['--chat', 'extra'],
    ['--start', 'pi:-1'], ['--start', 'pi:1.5'], ['--send', 'msg', '--to'], ['--close', 'Atlas']
  ]) {
    await assert.rejects(ekko(...args))
  }

  forceId = randomUUID()
  await assert.rejects(ekko('--start', 'pi:2'), /already in use/)
  await assert.rejects(ekko('--send', 'x', '--to', forceId), /Not running/)
  assert.equal(terminals.size, 0)
  const interrupted = spawn(process.execPath, [entry, '--start', 'pi'], { cwd, env, windowsHide: true, timeout: 8000 })
  interrupted.stdout.destroy()
  const [exitCode] = await once(interrupted, 'close')
  assert.equal(exitCode, 1)
  await assert.rejects(ekko('--send', 'hi', '--to', forceId), /Not running/)
  assert.equal(terminals.size, 0)
  forceId = undefined

  const start = await ekko('--start', 'codex:2', 'cc:', '3', 'pi')
  const ids = start.stdout.trim().split(/\r?\n/)
  assert.equal(new Set(ids).size, 6)
  assert.equal(terminals.size, 6)
  const rows = (await ekko('--list')).stdout.trim().split(/\r?\n/).slice(1).map(row => row.split('\t'))
  assert.equal(rows.length, 6)
  assert.equal(new Set(rows.map(row => row[2])).size, 6)
  assert.deepEqual(ids.map(id => rows.find(row => row[1] === id)[0]), ['codex', 'codex', 'cc', 'cc', 'cc', 'pi'])
  for (const [terminal, id] of terminals) {
    assert.equal(terminal.options.env.EKKO_WORKSPACE_ID, scope)
    assert.equal(terminal.options.env.EKKO_TERMINAL_ID, rows.find(row => row[1] === id)[2])
    assert.equal(terminal.options.iconPath.id, 'gitlens-commit-view')
    assert.equal(terminal.options.cwd, cwd)
    assert.equal(terminal.options.isTransient, true)
  }

  const [id] = ids
  assert.equal((await ekko('--attach', id.toUpperCase())).stdout.trim(), id)
  assert.equal(terminals.size, 6)
  assert.equal(state.messages.length, 0)
  await assert.rejects(ekko('--attach', randomUUID()), /No .*session/i)
  assert.deepEqual(state.agents.map(agent => agent.id).sort(), [...ids].sort())
  const name = id => state.agents.find(agent => agent.id === id).name
  const [sender, first, second] = [id, ids[2], ids[3]].map(name)
  assert.notEqual(first, second)
  env.EKKO_TERMINAL_ID = rows.find(row => row[1] === id)[2]
  const send = () => ekko('--send', 'same text', '--to', ids[2], ids[3], ids[2])
  await Promise.all([send(), send()])
  assert.equal(state.messages.length, 6)
  assert.equal(new Set(state.messages.map(m => m.id)).size, 6)
  for (const [author, to] of [[sender, [first, second]], [first, [sender]], [second, [sender]]]) {
    const matches = state.messages.filter(m => m.author === author)
    assert.equal(matches.length, 2)
    for (const m of matches) {
      assert.deepEqual(m.to, to)
      assert.equal(m.body, author === sender ? 'same text' : agentHeader(id) + 'same text')
    }
  }
  delete env.EKKO_TERMINAL_ID
  await assert.rejects(ekko('--close', id, 'Atlas'))
  const text = '中文 "quoted" & $100\n第二行'
  assert.equal((await ekko('--send', text, '--to', id)).stdout.trim(), cliHeader + text)
  const replies = await ekko('--send', 'yes', '--to', ...ids)
  assert.deepEqual(replies.stdout.trim().split(/\r?\n/).sort(), ids.map(id => '[' + id + '] ' + cliHeader + 'yes').sort())
  const absent = randomUUID()
  await assert.rejects(ekko('--send', 'hello', '--to', id, absent, id.toUpperCase()), err => {
    assert.equal(err.stdout.trim(), '[' + id + '] ' + cliHeader + 'hello')
    assert.match(err.stderr, /Not running/)
    return true
  })

  const manual = [...terminals.keys()].find(terminal => terminal.id === ids.at(-1))
  manual.dispose()
  await assert.rejects(ekko('--send', 'hi', '--to', ids.pop()), /Not running/)
  const stalled = assert.rejects(ekko('--send', 'stall', '--to', id), /Session closed/)
  await Promise.race([inFlight.promise, stalled])
  await ekko('--close', ...ids)
  await stalled
  assert.equal(terminals.size, 0)
  assert.deepEqual(state.agents, [])
  assert.equal(state.messages.length, 6)
  await assert.rejects(ekko('--send', 'hi', '--to', id), /Not running/)
  const detachedId = (await ekko('--start', 'pi')).stdout.trim()
  const [native] = terminals.keys()
  native.disconnect()
  await assert.rejects(ekko('--send', 'hi', '--to', detachedId), /Not running/)
  assert.ok(!(await ekko('--list')).stdout.includes(detachedId))
  assert.equal(terminals.size, 1)
  native.dispose()
  host.dispose()
  await assert.rejects(ekko('--start', 'cc'), /No Ekko terminal host/)
})

test('attach shows only new native exchanges, and close leaves a borrowed terminal alone', async t => {
  const cwd = process.cwd()
  const scope = randomUUID()
  const [codex, pi, cc] = [randomUUID(), randomUUID(), randomUUID()]
  const env = { ...process.env, EKKO_WORKSPACE_ID: scope, EKKO_TERMINAL_ID: undefined,
    PI_SESSION_ID: undefined, CLAUDE_CODE_SESSION_ID: undefined, CODEX_THREAD_ID: codex }
  const ekko = (...args) => promisify(execFile)(process.execPath, [entry, ...args], { cwd, env, windowsHide: true, timeout: 5000 })
  const commands = []
  const vscode = {
    commands: { executeCommand: command => commands.push(command) },
    Uri: { file: path => ({ fsPath: path }) },
    workspace: { getWorkspaceFolder: uri => uri.fsPath === cwd ? {} : undefined },
    window: { onDidCloseTerminal: () => ({ dispose() {} }) }
  }
  const native = async id => ({
    provider: id === codex ? 'codex' : id === pi ? 'pi' : 'cc',
    cwd: [codex, pi, cc].includes(id) ? cwd : tmpdir(),
    active: async () => true, ask: async text => 'answer ' + text
  })
  let state
  const host = serve(vscode, scope, channel(next => { state = next }, scope).observe, native)
  t.after(() => host.dispose())
  await assert.rejects(ekko('--attach', randomUUID()), /outside this VS Code workspace/)
  await ekko('--attach', pi)
  assert.equal((await ekko('--send', 'before', '--to', pi)).stdout.trim(), 'answer ' + cliHeader + 'before')
  await ekko('--attach', codex)
  await ekko('--attach', cc)
  await ekko('--attach', codex)
  const secondScope = randomUUID()
  const second = serve(vscode, secondScope, undefined, native)
  t.after(() => second.dispose())
  await assert.rejects(promisify(execFile)(process.execPath, [entry, '--attach', codex],
    { cwd, env: { ...env, EKKO_WORKSPACE_ID: secondScope }, windowsHide: true, timeout: 5000 }), /another window/)
  assert.equal(state.agents.length, 3)
  assert.equal(state.messages.length, 0)
  assert.match((await ekko('--list')).stdout, new RegExp(codex + '\\s+\\(attached\\)'))
  env.EKKO_WORKSPACE_ID = secondScope
  await assert.rejects(ekko('--send', 'wrong window', '--to', pi), /Not running/)
  delete env.EKKO_WORKSPACE_ID
  assert.ok((await ekko('--list')).stdout.includes(codex))
  await ekko('--chat')
  assert.deepEqual(commands, ['ekko.openLiveChat'])
  assert.equal(state.messages.length, 0)
  await ekko('--send', 'after', '--to', pi, cc)
  env.EKKO_WORKSPACE_ID = scope
  const [p, c, a] = state.agents.map(agent => agent.name)
  assert.deepEqual(state.messages[0].to, [p, a])
  assert.equal(state.messages[0].author, c)
  assert.equal(state.messages[0].body, 'after')
  assert.ok(state.messages.slice(1).every(m => m.body === 'answer ' + agentHeader(codex) + 'after'))
  assert.equal(state.messages.length, 3)
  env.PI_SESSION_ID = pi
  await ekko('--send', 'return', '--to', codex.slice(0, 12))
  assert.equal(state.messages[3].author, p)
  assert.equal(state.messages[4].body, 'answer ' + agentHeader(pi) + 'return')
  delete env.PI_SESSION_ID
  env.CLAUDE_CODE_SESSION_ID = cc
  await ekko('--send', 'cc', '--to', codex)
  assert.equal(state.messages[5].author, a)
  assert.equal((await ekko('--close', codex)).stdout.trim(), 'Detached ' + codex)
  await assert.rejects(ekko('--send', 'detached', '--to', codex), /Not running/)
  assert.equal(state.agents.length, 2)
  delete env.CLAUDE_CODE_SESSION_ID
  await ekko('--send', 'private', '--to', pi)
  assert.equal(state.messages.length, 7)
  delete env.EKKO_WORKSPACE_ID
  await assert.rejects(ekko('--list'), /integrated terminal/i)
  await assert.rejects(ekko('--chat'), /integrated terminal/i)
})

test('native Claude and Pi can initiate without an inbox, and Pi can gain one without replay', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ekko self '))
  const scope = randomUUID()
  const pi = randomUUID(), cc = randomUUID()
  const original = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = cwd
  mkdirSync(join(cwd, 'sessions'))
  const session = join(cwd, 'sessions', process.pid + '.json')
  writeFileSync(session, JSON.stringify({ sessionId: cc, cwd, pid: process.pid, startedAt: Date.now() }))
  const piFile = join(cwd, pi + '.jsonl')
  const env = { ...process.env, EKKO_WORKSPACE_ID: scope, EKKO_TERMINAL_ID: undefined,
    PI_SESSION_ID: pi, PI_SESSION_FILE: piFile, CLAUDE_CODE_SESSION_ID: undefined }
  const ekko = (...args) => promisify(execFile)(process.execPath, [entry, ...args], { cwd, env, windowsHide: true, timeout: 5000 })
  let state, inbox
  const host = serve({
    Uri: { file: path => ({ fsPath: path }) },
    workspace: { getWorkspaceFolder: uri => uri.fsPath === cwd ? {} : undefined },
    window: { onDidCloseTerminal: () => ({ dispose() {} }) }
  }, scope, channel(snapshot => { state = snapshot }, scope).observe)
  t.after(() => {
    host.dispose()
    inbox?.close()
    if (original === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = original
    unlinkSync(piFile)
    unlinkSync(session)
    rmdirSync(join(cwd, 'sessions'))
    rmdirSync(cwd)
  })
  writeFileSync(piFile, JSON.stringify({ type: 'session', id: cc, cwd }))
  await assert.rejects(ekko('--attach', pi), /Invalid Pi session/)
  writeFileSync(piFile, JSON.stringify({ type: 'session', id: pi, cwd }) + '\nprivate history\n')
  assert.match((await ekko('--attach', pi)).stderr, /Send only/)
  assert.match((await ekko('--attach', cc)).stderr, /Send only/)
  assert.equal(state.agents.filter(agent => agent.outbound).length, 2)
  await assert.rejects(ekko('--send', 'hello', '--to', cc), /Claude needs/)
  await assert.rejects(ekko('--send', 'hello', '--to', pi), /Pi needs/)
  assert.deepEqual(state.messages, [])
  inbox = requests(({ info, text }, client) => client.end(JSON.stringify({ reply: info ? cwd : text + '!' })))
  await once(inbox.listen(pipeFor(scope, pi, 'pi')), 'listening')
  delete env.PI_SESSION_ID
  env.CLAUDE_CODE_SESSION_ID = cc
  assert.equal((await ekko('--attach', pi)).stderr, '')
  assert.equal(state.agents.length, 2)
  assert.deepEqual(state.messages, [])
  const reply = agentHeader(cc) + 'new!'
  assert.equal((await ekko('--send', 'new', '--to', pi)).stdout.trim(), reply)
  assert.deepEqual(state.messages.map(m => m.body), ['new', reply])
  assert.ok(state.messages[0].author.startsWith('Claude'))
  assert.ok(state.messages[1].author.startsWith('Pi'))
  inbox.close()
  writeFileSync(session, JSON.stringify({ sessionId: randomUUID(), pid: process.pid, cwd }))
  for (let i = 0; state.agents.length && i < 40; i++) await new Promise(resolve => setTimeout(resolve, 100))
  assert.deepEqual(state.agents, [])
})
