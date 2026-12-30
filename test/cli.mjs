import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const entry = resolve(import.meta.dirname, '../bin/ekko.mjs')

test('route by name without calling a model', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ekko test '))
  const name = '临时会话 ' + randomUUID()
  let running = false
  // Only the local echo program and Windows tools are visible to the host.
  const system = join(process.env.SystemRoot, 'System32')
  const env = { ...process.env, PATH: [cwd, system, join(system, 'WindowsPowerShell/v1.0')].join(';') }
  function ekko(...args) {
    const r = spawnSync(process.execPath, [entry, ...args], { cwd, env, encoding: 'utf8', timeout: 45000, windowsHide: true })
    if (r.error) throw r.error
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
  }

  const shim = join(cwd, 'claude.cmd')
  const echo = join(cwd, 'echo.cjs')
  writeFileSync(shim, '@"' + process.execPath + '" "%~dp0echo.cjs" %*\r\n')
  writeFileSync(echo, `
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const request = JSON.parse(line)
      console.log(JSON.stringify(request.type === 'control_request'
        ? { type: 'control_response', response: { subtype: 'success' } }
        : { type: 'result', subtype: 'success', session_id: process.argv.at(-1), result: request.message.content }))
    })
  `)
  t.after(() => {
    if (running) ekko('--close', name)
    unlinkSync(echo)
    unlinkSync(shim)
    rmdirSync(cwd)
  })

  const absent = randomUUID()
  for (const args of [['--start'], ['--start', name, '--agent', 'unknown'], ['--send', 'msg', '--to'], ['--close', name, absent]]) {
    assert.equal(ekko(...args).code, 1)
  }
  const start = ekko('--start', name, '--agent', 'claude')
  assert.equal(start.code, 0, start.err)
  running = true
  assert.match(ekko('--start', name).err, /Already running/)
  const text = '中文 "quoted" & $100\n第二行'
  assert.deepEqual(ekko('--send', text, '--to', name), { code: 0, out: text, err: '' })

  const partial = ekko('--send', 'hello', '--to', name, absent, name)
  assert.equal(partial.code, 1)
  assert.equal(partial.out, '[' + name + '] hello')
  assert.match(partial.err, /Not running/)
  assert.equal(ekko('--close', name).code, 0)
  running = false
  assert.match(ekko('--send', 'hi', '--to', name).err, /Not running/)
})
