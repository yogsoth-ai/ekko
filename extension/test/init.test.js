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
