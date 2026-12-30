import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const entry = resolve(import.meta.dirname, '../bin/ekko.mjs')

test('route by native ID without calling a model', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ekko test '))
  let id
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
    if (id) ekko('--close', id)
    unlinkSync(echo)
    unlinkSync(shim)
    rmdirSync(cwd)
  })

  const absent = randomUUID()
  for (const args of [['--start'], ['--start', 'Atlas'], ['--start', 'claude'], ['--send', 'msg', '--to'], ['--close', 'Atlas']]) {
    assert.equal(ekko(...args).code, 1)
  }
  const start = ekko('--start', 'cc')
  assert.equal(start.code, 0, start.err)
  id = start.out
  assert.match(id, /^[a-f0-9-]{36}$/)
  const text = '中文 "quoted" & $100\n第二行'
  assert.deepEqual(ekko('--send', text, '--to', id), { code: 0, out: text, err: '' })

  const partial = ekko('--send', 'hello', '--to', id, absent, id.toUpperCase())
  assert.equal(partial.code, 1)
  assert.equal(partial.out, '[' + id + '] hello')
  assert.match(partial.err, /Not running/)
  assert.equal(ekko('--close', id).code, 0)
  assert.match(ekko('--send', 'hi', '--to', id).err, /Not running/)
  id = undefined
})
