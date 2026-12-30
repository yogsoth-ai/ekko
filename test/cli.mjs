import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const entry = resolve(import.meta.dirname, '../bin/ekko.mjs')

test('route by native ID without calling a model', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ekko test '))
  let ids = []
  const piId = randomUUID()
  // Only the local echo program and Windows tools are visible to the host.
  const system = join(process.env.SystemRoot, 'System32')
  const env = { ...process.env, PATH: [cwd, system, join(system, 'WindowsPowerShell/v1.0')].join(';') }
  function ekko(...args) {
    const r = spawnSync(process.execPath, [entry, ...args], { cwd, env, encoding: 'utf8', timeout: 45000, windowsHide: true })
    if (r.error) throw r.error
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
  }

  const shims = ['claude.cmd', 'pi.cmd'].map(file => join(cwd, file))
  const echo = join(cwd, 'echo.cjs')
  for (const shim of shims) writeFileSync(shim, '@"' + process.execPath + '" "%~dp0echo.cjs" %*\r\n')
  writeFileSync(echo, `
    const send = event => console.log(JSON.stringify(event))
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const request = JSON.parse(line)
      if (request.type === 'get_state') return send({ command: 'get_state', success: true, data: { sessionId: '${piId}' } })
      if (request.type === 'prompt') {
        send({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: request.message }] } })
        return send({ type: 'agent_settled' })
      }
      if (request.type === 'control_request') return send({ type: 'control_response', response: { subtype: 'success' } })
      send({ type: 'result', subtype: 'success', session_id: process.argv.at(-1), result: request.message.content })
    })
  `)
  t.after(() => {
    if (ids.length) ekko('--close', ...ids)
    unlinkSync(echo)
    for (const shim of shims) unlinkSync(shim)
    rmdirSync(cwd)
  })

  const absent = randomUUID()
  for (const args of [
    ['--start'], ['--start', 'Atlas'], ['--start', 'claude'], ['--start', 'cc:0'],
    ['--start', 'pi:-1'], ['--start', 'pi:1.5'], ['--send', 'msg', '--to'], ['--close', 'Atlas']
  ]) {
    assert.equal(ekko(...args).code, 1)
  }

  // Both fake Pi instances return the same ID. Neither should remain after failure.
  const conflict = ekko('--start', 'pi:2')
  assert.equal(conflict.code, 1)
  assert.equal(conflict.out, '')
  assert.match(conflict.err, /already in use/)
  assert.match(ekko('--send', 'hi', '--to', piId).err, /Not running/)

  // A caller that cannot receive its ID must not leave a hidden session behind.
  const interrupted = spawn(process.execPath, [entry, '--start', 'pi'], { cwd, env, windowsHide: true, timeout: 45000 })
  interrupted.stdout.destroy()
  const [exitCode] = await once(interrupted, 'close')
  assert.equal(exitCode, 1)
  assert.match(ekko('--send', 'hi', '--to', piId).err, /Not running/)

  const start = ekko('--start', 'cc:', '2', 'pi')
  assert.equal(start.code, 0, start.err)
  ids = start.out.split(/\r?\n/)
  assert.equal(ids.length, 3)
  assert.equal(new Set(ids).size, 3)
  assert.equal(ids[2], piId)
  const [id] = ids
  assert.equal(ekko('--close', id, 'Atlas').code, 1)
  const text = '中文 "quoted" & $100\n第二行'
  assert.deepEqual(ekko('--send', text, '--to', id), { code: 0, out: text, err: '' })
  const replies = ekko('--send', 'yes', '--to', ...ids)
  assert.equal(replies.code, 0, replies.err)
  assert.deepEqual(replies.out.split(/\r?\n/).sort(), ids.map(id => '[' + id + '] yes').sort())

  const partial = ekko('--send', 'hello', '--to', id, absent, id.toUpperCase())
  assert.equal(partial.code, 1)
  assert.equal(partial.out, '[' + id + '] hello')
  assert.match(partial.err, /Not running/)
  assert.equal(ekko('--close', ...ids).code, 0)
  assert.match(ekko('--send', 'hi', '--to', id).err, /Not running/)
  ids = []
})
