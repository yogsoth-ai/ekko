import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { isAbsolute, join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { attach } from '../vscode/bridge.mjs'
import { serve } from '../vscode/terminals.mjs'
import { pipeFor, workspacePipe } from '../vscode/pipe.mjs'

const entry = resolve(import.meta.dirname, '../bin/ekko.mjs')

test('full IDs need the correct workspace even when connecting directly to an adapter', async t => {
  const id = randomUUID()
  const scope = randomUUID()
  const address = pipeFor(scope, id, 'bridge')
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
  const send = workspace => promisify(execFile)(process.execPath, [entry, '--send', 'hello', '--to', id],
    { cwd: tmpdir(), env: { ...process.env, EKKO_WORKSPACE_ID: workspace }, windowsHide: true, timeout: 4000 })
  await assert.rejects(send(undefined), /Not running/)
  await assert.rejects(send(randomUUID()), /Not running/)
  const result = await send(scope)
  assert.equal(result.stdout.trim(), 'reply [FROM=cli | VIA=Ekko] hello')
  assert.equal(received, '')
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
        const peer = attach(options.env, id, async text => {
          if (text.endsWith('] stall')) return new Promise(() => {})
          return text
        })
        terminals.set(terminal, id)
        return terminal
      }
    }
  }
  const host = serve(vscode, scope)
  t.after(() => {
    host.dispose()
    rmdirSync(cwd)
  })
  const ekko = (...args) => promisify(execFile)(process.execPath, [entry, ...args], { cwd, env, windowsHide: true, timeout: 8000 })
  for (const args of [
    ['--start'], ['--start', 'Atlas'], ['--start', 'claude'], ['--start', 'cc:0'],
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

  const privileged = (await ekko('--start', '--full-access', 'codex', 'cc')).stdout.trim().split(/\r?\n/)
  const [codex, claude] = privileged.map(id => [...terminals.keys()].find(t => t.id === id).options)
  assert.equal(codex.env.EKKO_FULL_ACCESS, '1')
  assert.match(claude.shellArgs.join(' '), /--dangerously-skip-permissions/)
  await ekko('--close', ...privileged)
  assert.equal(terminals.size, 0)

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
    assert.ok(isAbsolute(terminal.options.shellPath))
    assert.notEqual(terminal.options.env.EKKO_FULL_ACCESS, '1')
    assert.doesNotMatch(terminal.options.shellArgs.join(' '), /--dangerously/)
  }

  const [id] = ids
  const talk = async (extra, ...args) => (await promisify(execFile)(process.execPath, [entry, ...args], {
    cwd, env: { ...env, CODEX_THREAD_ID: undefined, CODEX_SESSION_ID: undefined, EKKO_TERMINAL_ID: undefined,
      CLAUDE_CODE_SESSION_ID: undefined, ...extra }, timeout: 5000
  })).stdout.trim()
  const sender = { EKKO_TERMINAL_ID: rows.find(row => row[1] === id)[2] }
  const chat = async () => JSON.parse(await talk({}, '--chat', '--json'))
  assert.equal((await chat()).agents.length, 6)
  await assert.rejects(talk({}, '--chat', '@Claude ambiguous'), /无法确定|ambiguous/i)
  await assert.rejects(talk({ CODEX_THREAD_ID: randomUUID() }, '--chat', 'should not post'), /attach/)
  assert.equal((await chat()).messages.length, 0)
  const header = '[FROM=agent | UUID=' + id + ' | VIA=Ekko] '
  assert.equal(await talk(sender, 'chat', '@Pi hello'), header + '@Pi hello')
  const broadcast = await talk(sender, '--chat', 'hello team')
  assert.equal(broadcast.split(/\r?\n/).length, ids.length - 1)
  assert.ok(!broadcast.includes('[' + id + '] '))
  const messages = (await chat()).messages
  assert.equal(messages.length, 2 + ids.length)
  assert.equal(messages[0].author, 'Codex · ' + id.slice(-8))
  assert.equal(messages[0].body, '@Pi hello')
  assert.equal(messages[2].broadcast, true)
  assert.deepEqual(messages[2].to.sort(), (await chat()).agents.filter(a => a.id !== id).map(a => a.name).sort())
  assert.equal(await talk(sender, '--send', 'stand by', '--to', ids[3]), header + 'stand by')
  assert.match(await talk({}, '--chat'), /stand by/)
  assert.equal((await chat()).messages.length, messages.length + 2)
  await assert.rejects(promisify(execFile)(process.execPath, [entry, 'detach'], {
    cwd, env: { ...env, CODEX_THREAD_ID: id, CLAUDE_CODE_SESSION_ID: undefined }
  }), /only for native sessions/i)
  assert.ok((await ekko('--list')).stdout.includes(id))
  await assert.rejects(ekko('--close', id, 'Atlas'))
  const text = '中文 "quoted" & $100\n第二行'
  assert.equal((await ekko('--send', text, '--to', id)).stdout.trim(), '[FROM=cli | VIA=Ekko] ' + text)
  const replies = await ekko('--send', 'yes', '--to', ...ids)
  assert.deepEqual(replies.stdout.trim().split(/\r?\n/).sort(), ids.map(id => '[' + id + '] [FROM=cli | VIA=Ekko] yes').sort())
  assert.equal((await chat()).messages.length, messages.length + 2)
  const absent = randomUUID()
  await assert.rejects(ekko('--send', 'hello', '--to', id, absent, id.toUpperCase()), err => {
    assert.equal(err.stdout.trim(), '[' + id + '] [FROM=cli | VIA=Ekko] hello')
    assert.match(err.stderr, /Not running/)
    return true
  })

  const manual = [...terminals.keys()].find(terminal => terminal.id === ids.at(-1))
  manual.dispose()
  await assert.rejects(ekko('--send', 'hi', '--to', ids.pop()), /Not running/)
  const stalled = assert.rejects(ekko('--send', 'stall', '--to', id), /Session closed|Not running/)
  await ekko('--close', ...ids)
  await stalled
  assert.equal(terminals.size, 0)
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
