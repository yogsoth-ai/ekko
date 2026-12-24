'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { DatabaseSync } = require('node:sqlite')
const { initialize } = require('../../skills/ekko-init/scripts/init.cjs')

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko 初始化 & '))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const channel = path.join(root, 'channel')
  return { root, channel, file: path.join(channel, 'ekko.db'), ignore: path.join(channel, '.gitignore') }
}

test('initialize creates the v1 channel and keeps its history and project ignore rules on repeat', t => {
  const { root, channel, file, ignore } = project(t)
  fs.mkdirSync(channel)
  fs.writeFileSync(ignore, 'my-project.log')
  initialize(root)
  const db = new DatabaseSync(file, { readOnly: false })
  try {
    assert.equal(db.prepare('PRAGMA application_id').get().application_id, 0x454b4b4f)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1)
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal')
    db.exec("INSERT INTO agents(id, name) VALUES ('a', 'Vega'), ('b', 'Reed')")
    assert.throws(() => db.exec("INSERT INTO agents(id, name) VALUES ('c', 'Reed')"), /UNIQUE/)
    db.exec("INSERT INTO messages(author, stamp, body, receipt, digest) VALUES ('a', 'now', '交接', 'r', 'd')")
    db.exec("INSERT INTO mentions(target, msg) VALUES ('b', 1)")
  } finally {
    db.close()
  }
  initialize(root)
  const reopened = new DatabaseSync(file, { readOnly: true })
  try {
    const row = reopened.prepare('SELECT body FROM messages JOIN mentions ON msg = id WHERE target = ?').get('b')
    assert.equal(row.body, '交接')
  } finally {
    reopened.close()
  }
  assert.equal(fs.readFileSync(ignore, 'utf8'), 'my-project.log\n/ekko.db\n/ekko.db-*\n')
})

test('a malformed, foreign or newer database is never adopted or rewritten', t => {
  const { root, channel, file, ignore } = project(t)
  fs.mkdirSync(channel)
  for (const contents of ['', 'not SQLite']) {
    fs.writeFileSync(file, contents)
    assert.throws(() => initialize(root), /database|SQLite/i)
    assert.equal(fs.readFileSync(file, 'utf8'), contents)
  }
  fs.truncateSync(file)
  for (const sql of [
    'CREATE TABLE unrelated(value TEXT)',
    'PRAGMA application_id=0x454b4b4f; PRAGMA user_version=77',
    'PRAGMA user_version=1',
  ]) {
    const foreign = new DatabaseSync(file)
    foreign.exec(sql)
    foreign.close()
    const before = fs.readFileSync(file)
    assert.throws(() => initialize(root), /database|schema|table/i)
    assert.deepEqual(fs.readFileSync(file), before)
  }
  assert.equal(fs.existsSync(ignore), false)
})

test('initialize rejects invalid roots, linked channels and unsafe project files', t => {
  const { root, channel, file, ignore } = project(t)
  const outside = project(t)
  const missing = path.join(root, 'missing')
  assert.throws(() => initialize(missing), /directory/i)
  assert.equal(fs.existsSync(missing), false)
  fs.writeFileSync(missing, 'file')
  assert.throws(() => initialize(missing), /directory/i)
  fs.symlinkSync(outside.root, channel, 'junction')
  assert.throws(() => initialize(root), /directory/i)
  assert.deepEqual(fs.readdirSync(outside.root), [])
  fs.unlinkSync(channel)
  fs.mkdirSync(channel)
  for (const target of [file, ignore]) {
    fs.mkdirSync(target)
    assert.throws(() => initialize(root), /regular file/i)
    fs.rmdirSync(target)
  }
  fs.writeFileSync(file + '-wal', 'do not overwrite')
  assert.throws(() => initialize(root), /wal/i)
  assert.equal(fs.existsSync(file), false)
  assert.equal(fs.readFileSync(file + '-wal', 'utf8'), 'do not overwrite')
})

const asset = 'ekko-win32-x64.vsix'
const bytes = Buffer.from('abc')
const checksum = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const entry = checksum + '  ' + asset
const { bootstrap } = require('../../skills/ekko-init/scripts/init.cjs')

test('offline installation refuses corrupt packages and missing or duplicate checksum entries', async t => {
  const { root, channel } = project(t)
  const from = project(t).root
  fs.writeFileSync(path.join(from, asset), bytes)
  for (const sums of ['bad  ' + asset, entry + '.bak', entry + '\n' + entry, '0'.repeat(64) + '  ' + asset]) {
    fs.writeFileSync(path.join(from, 'SHA256SUMS'), sums)
    await assert.rejects(bootstrap({ root, from }, { install: assert.fail }), /SHA256/)
    assert.equal(fs.existsSync(channel), false)
  }
})

test('only the verified bytes reach the installer and failed installation leaves no channel', async t => {
  const { root, channel, file } = project(t)
  const from = project(t).root
  const source = path.join(from, asset)
  fs.writeFileSync(source, bytes)
  fs.writeFileSync(path.join(from, 'SHA256SUMS'), entry + '\r\n' + checksum + '  ekko-init.zip\r\n')
  let staged
  const install = vsix => {
    staged = vsix
    assert.equal(path.basename(vsix), asset)
    fs.writeFileSync(source, 'changed')
    assert.deepEqual(fs.readFileSync(vsix), bytes)
    throw new Error('install refused')
  }
  await assert.rejects(bootstrap({ root, from }, { install }), /install refused/)
  assert.equal(fs.existsSync(staged), false)
  assert.equal(fs.existsSync(channel), false)
  fs.writeFileSync(source, bytes)
  await bootstrap({ root, from }, { install: vsix => { staged = vsix } })
  assert.equal(fs.existsSync(file), true)
  assert.equal(fs.existsSync(staged), false)
})

test('download uses the pinned release and checks status before attempting installation', async t => {
  const { root, file } = project(t)
  const base = 'https://github.com/yogsoth-ai/ekko/releases/download/v' + require('../package.json').version + '/'
  const request = url => {
    if (url === base + 'SHA256SUMS') return new Response(entry)
    if (url === base + asset) return new Response(bytes)
    assert.fail('Unexpected URL ' + url)
  }
  const offline = () => new Response('missing', { status: 404 })
  await assert.rejects(bootstrap({ root }, { request: offline, install: assert.fail }), /404/)
  assert.equal(fs.existsSync(file), false)
  await bootstrap({ root }, { request, install: vsix => assert.deepEqual(fs.readFileSync(vsix), bytes) })
  assert.ok(fs.existsSync(file))
})

const { spawnSync } = require('node:child_process')
const script = require.resolve('../../skills/ekko-init/scripts/init.cjs')

function run(args, env) {
  return spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', windowsHide: true })
}

test('the command requires explicit, unambiguous project and release paths', t => {
  const { root } = project(t)
  for (const args of [[], ['--root'], ['--root', ''], ['--root', root, '--from', ''],
    ['--root', root, '--root', root], ['--root', root, '--typo', root]]) {
    const result = run(args, { PATH: '' })
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, /--root|--from|--typo/)
  }
  assert.deepEqual(fs.readdirSync(root), [])
})

test('Windows CLI installs in an isolated profile with literal arguments and reports available agents',
  { skip: process.platform !== 'win32' || process.arch !== 'x64' }, t => {
    const { root, file } = project(t)
    const from = project(t).root
    fs.writeFileSync(path.join(from, asset), bytes)
    fs.writeFileSync(path.join(from, 'SHA256SUMS'), entry)
    const home = project(t).root
    const bin = path.join(home, 'bin')
    const cli = path.join(home, 'b0a88f1ae0', 'resources', 'app', 'out', 'cli.js')
    fs.mkdirSync(bin)
    fs.mkdirSync(path.dirname(cli), { recursive: true })
    fs.writeFileSync(path.join(bin, 'code.cmd'), String.raw`"%~dp0..\Code.exe" "%~dp0..\b0a88f1ae0\resources\app\out\cli.js" %*`)
    fs.copyFileSync(process.execPath, path.join(home, 'Code.exe'))
    fs.writeFileSync(path.join(bin, 'codex.cmd'), '')
    fs.writeFileSync(cli, `
      const fs = require('node:fs')
      const args = process.argv.slice(2)
      if (process.env.ELECTRON_RUN_AS_NODE !== '1') process.exit(2)
      if (args.includes('--install-extension')) {
        const vsix = args[args.indexOf('--install-extension') + 1]
        fs.writeFileSync(process.env.RECORD, JSON.stringify({ args, data: fs.readFileSync(vsix, 'utf8') }))
      } else if (args.includes('--version')) console.log('1.151.0\\nx\\nx64')
      else if (args.includes('--list-extensions')) console.log('yogsoth-ai.ekko@2.1.0')
      else process.exit(3)
    `)
    const env = {
      PATH: bin, TEMP: home, TMP: home, RECORD: path.join(home, 'args.json'),
      EKKO_USER_DATA_DIR: path.join(home, '%TEMP% & (local) !'),
      EKKO_EXTENSIONS_DIR: path.join(home, '扩展 ^ & 100%'),
    }
    const args = ['--root', root, '--from', from]
    const result = run(args, env)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /codex.*found/i)
    assert.match(result.stdout, /gemini.*missing/i)
    assert.ok(result.stdout.includes(file))
    const record = JSON.parse(fs.readFileSync(env.RECORD, 'utf8'))
    assert.equal(record.data, 'abc')
    for (const [key, value] of [['--user-data-dir', env.EKKO_USER_DATA_DIR], ['--extensions-dir', env.EKKO_EXTENSIONS_DIR]]) {
      assert.ok(record.args.includes(key))
      assert.equal(record.args[record.args.indexOf(key) + 1], value)
    }
    assert.ok(fs.existsSync(file))
    assert.equal(run(args, env).status, 0)
  })
