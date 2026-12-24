'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { History, recipients } = require('../history')

const owner = { id: 'human', name: 'Pthahnix', icon: '' }
const vega = { id: 'a', name: 'Vega', icon: 'star-full' }
const reed = { id: 'b', name: 'Reed', icon: 'flame' }
const lin = { id: 'c', name: '林', icon: 'leaf' }
const team = [vega, reed, lin]

test('broadcast reaches the active team except the sender', () => {
  assert.deepEqual(recipients('pause', owner.id, team), team)
  assert.deepEqual(recipients('pause', reed.id, team), [vega, lin])
})

test('mentions select one copy per target, including explicit reports to the user', () => {
  assert.deepEqual(recipients('@Pthahnix 完成', vega.id, team), [owner])
  assert.deepEqual(recipients('请@林、@Reed，@林。\n@Pthahnix', vega.id, team), [lin, reed, owner])
})

test('reject the whole send for unknown, malformed or self targets', () => {
  for (const body of ['@', '@！', '@ Reed', '@@Reed', '@Reed@林', '@Reed @Gone', '@...', '＠Reed']) {
    assert.throws(() => recipients(body, vega.id, team), /recipient/, body)
  }
  assert.throws(() => recipients('@Reed @Vega', vega.id, team), /self/)
  assert.throws(() => recipients('@Pthahnix', owner.id, team), /self/)
})

test('same-line code fences do not hide later targets and Windows paths cannot add targets', () => {
  const code = '~'.repeat(3) + 'a' + '~'.repeat(3)
  const ticks = String.fromCharCode(96).repeat(3)
  for (const line of [code, ticks + 'sample @林' + ticks]) {
    assert.deepEqual(recipients(line + '\n@Pthahnix progress', vega.id, team), [owner])
    assert.throws(() => recipients(line + '\n@Gone progress', vega.id, team), /recipient/)
  }
  assert.deepEqual(recipients('@Reed "D:\\data\\@林" "\\\\local\\a b\\@林" "D:/@林"', vega.id, team), [reed])
  assert.deepEqual(recipients('"@Reed" hello', vega.id, team), [reed])
})

test('addresses in code or email are literal text', () => {
  const body = 'hi @Reed. me+dev@example.org `@林`\n```js\n@decorator\n```\n~~~\n@Vega\n~~~'
  assert.deepEqual(recipients(body, owner.id, team), [reed])
  assert.deepEqual(recipients('`@Reed` me@example.com', lin.id, team), [vega, reed])
  assert.deepEqual(recipients('``@Vega`` @Reed，联系 test@example.com', owner.id, team), [reed])
  assert.deepEqual(recipients('讨论 @Reed 条目，`＠123`', owner.id, team), [reed])
  assert.throws(() => recipients('@Reed.user@example.org', lin.id, team), /recipient/)
})

function project() {
  const root = mkdtempSync(join(tmpdir(), 'ekko 历史 #'))
  mkdirSync(join(root, 'channel'))
  writeFileSync(join(root, 'channel', 'ekko.db'), '')
  return root
}

function open(t, root = project()) {
  let history
  t.after(() => {
    history?.close()
    rmSync(root, { recursive: true, force: true })
  })
  history = new History(root)
  return history
}

test('a project keeps original identities and individual receipts across restarts', t => {
  const root = project()
  const first = new History(root)
  const sender = { ...vega }
  const target = { ...reed }
  const body = '@Reed @林 收到\r\n第二行'
  let id
  try {
    id = first.append(sender, body, [target, lin])
    sender.name = 'Nova'
    sender.icon = 'rocket'
    target.name = 'Willow'
    first.update(id, target.id, 'failed', '手动接管')
    first.update(id, lin.id, 'submitted')
  } finally {
    first.close()
  }
  const reopened = open(t, root)
  const [{ stamp }] = reopened.page()
  assert.match(stamp, /^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d$/)
  assert.ok(Number.isSafeInteger(id))
  assert.deepEqual(reopened.page(), [{
    id, stamp, author: 'Vega', icon: 'star-full', body,
    deliveries: [
      { name: 'Reed', status: 'failed', reason: '手动接管' },
      { name: '林', status: 'submitted', reason: '' },
    ],
  }])
  assert.deepEqual(open(t).page(), [])
})

test('receipt refresh selects only requested messages visible to the original viewer', t => {
  const history = open(t)
  const first = history.append(vega, '@Reed old', [reed])
  const hidden = history.append(lin, '@Pthahnix private', [owner])
  for (let i = 0; i < 61; i++) history.append(owner, 'later', [reed])
  const last = history.append(reed, '@Vega reply', [vega])
  history.update(first, reed.id, 'failed', 'offline')
  const ids = [last, hidden, first, first, last + 1]
  assert.equal(history.page(reed.id).length, 60)
  assert.deepEqual(history.byIds(reed.id, ids).map(m => m.id), [first, last])
  assert.deepEqual(history.byIds('replacement', ids), [])
  assert.deepEqual(history.byIds(owner.id, ids).map(m => m.id), [first, hidden, last])
  assert.deepEqual(history.byIds(reed.id, [first])[0].deliveries,
    [{ name: 'Reed', status: 'failed', reason: 'offline' }])
  assert.deepEqual(history.byIds(reed.id, []), [])
})

test('only a changed, persisted receipt notifies the panel of this project', t => {
  const history = open(t)
  const other = open(t)
  const id = history.append(vega, 'review', [reed])
  const reasons = []
  history.on('receipt', message => {
    reasons.push(history.byIds(vega.id, [message])[0].deliveries[0].reason)
  })
  other.update(other.append(vega, 'other', [reed]), reed.id, 'failed', 'other')
  history.update(id, 'missing', 'failed', 'missing')
  history.update(id, reed.id, 'failed', 'offline')
  history.update(id, reed.id, 'failed', 'offline')
  history.update(id, reed.id, 'failed', 'timeout')
  assert.deepEqual(reasons, ['offline', 'timeout'])
})

test('a broken target snapshot cannot leave a partial message in the channel', t => {
  const history = open(t)
  assert.throws(() => history.append(vega, 'test', [lin, { ...reed, id: null }]))
  assert.deepEqual(history.page(), [])
  history.append(vega, '@Pthahnix done', [owner])
  assert.deepEqual(history.page()[0].deliveries, [{ name: 'Pthahnix', status: 'delivered', reason: '' }])
})

test('paging filters by sender and recipient IDs before applying the cursor and count', t => {
  const history = open(t)
  const first = history.append(vega, '@Reed 1', [reed])
  const second = history.append(reed, '@Pthahnix 2', [owner])
  const third = history.append(lin, '@Vega 3', [vega])
  const replacement = { ...reed, id: 'new' }
  const last = history.append(owner, '4', [vega, lin, replacement])
  const ids = (...args) => history.page(...args).map(m => m.id)
  assert.deepEqual(ids(), [first, second, third, last])
  assert.deepEqual(ids(owner.id, last, 2), [second, third])
  assert.deepEqual(ids(vega.id, third), [first])
  assert.deepEqual(ids(reed.id, undefined, 2), [first, second])
  assert.deepEqual(ids(replacement.id), [last])
  assert.deepEqual(ids(lin.id, first), [])
})

test('initializing an empty file keeps the Go v1 protocol operational and separate', t => {
  const root = project()
  const history = open(t, root)
  history.append(vega, '@Reed private', [reed])
  const db = new DatabaseSync(join(root, 'channel', 'ekko.db'))
  try {
    assert.equal(db.prepare('PRAGMA application_id').get().application_id, 0x454b4b4f)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1)
    db.exec(`
      INSERT INTO agents(id, name) VALUES ('legacy', 'Old');
      INSERT INTO messages(author, stamp, body, receipt, digest) VALUES ('legacy','test','hello','r','d');
    `)
    assert.deepEqual(db.prepare('SELECT body FROM messages').all().map(row => row.body), ['hello'])
  } finally {
    db.close()
  }
})

test('foreign and unsupported databases are rejected without changing them', t => {
  for (const sql of ['CREATE TABLE other(value TEXT)', 'PRAGMA application_id=0x454b4b4f; PRAGMA user_version=2']) {
    const root = project()
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const file = join(root, 'channel', 'ekko.db')
    const db = new DatabaseSync(file)
    db.exec(sql)
    db.close()
    const before = readFileSync(file)
    assert.throws(() => new History(root).close(), /Ekko/)
    assert.deepEqual(readFileSync(file), before)
  }
})

test('Go v1 messages interleave with new posts for the user only, including after reopening', t => {
  const root = project()
  const db = new DatabaseSync(join(root, 'channel', 'ekko.db'))
  try {
    db.exec(`
      PRAGMA application_id=0x454b4b4f;
      PRAGMA user_version=1;
      CREATE TABLE agents(id TEXT PRIMARY KEY, name TEXT, active INTEGER);
      CREATE TABLE messages(id INTEGER PRIMARY KEY, author TEXT, stamp TEXT, body TEXT);
      CREATE TABLE mentions(target TEXT, msg INTEGER, PRIMARY KEY(target,msg));
      INSERT INTO agents VALUES ('a', 'Old', 0), ('b', 'Reader', 0);
      INSERT INTO messages VALUES (1, 'a', '2026/08/12 01:02:03', '@Reader old');
      INSERT INTO mentions VALUES ('b', 1);
    `)
    const history = new History(root)
    try {
      const id = history.append(owner, '@Reed private', [reed])
      db.exec("INSERT INTO messages VALUES (2, 'a', '2026/12/23 12:00:01', 'later')")
      const [old, current, later] = history.page()
      assert.deepEqual(old, {
        id: 1, author: 'Old', icon: '', stamp: '2026/08/12 01:02:03', body: '@Reader old',
        deliveries: [{ name: 'Reader', status: '旧版提及', reason: '' }],
      })
      assert.ok(current.id === id && old.id < id && later.id > id)
      assert.equal(later.body, 'later')
      assert.deepEqual(history.page(vega.id), [])
      assert.deepEqual(history.page(reed.id), [current])
      assert.deepEqual(history.page(owner.id, id, 1), [old])
    } finally {
      history.close()
    }
  } finally {
    db.close()
  }
  assert.deepEqual(open(t, root).page().map(m => m.body), ['@Reader old', '@Reed private', 'later'])
})

test('public posts are readable by peers while legacy and targeted DMs stay isolated', t => {
  const root = project()
  // Seed a pre-migration v2 table without visibility columns to verify zero retroactive leak
  const legacyDb = new DatabaseSync(join(root, 'channel', 'ekko.db'))
  try {
    legacyDb.exec(`
      PRAGMA application_id = 0x454b4b4f;
      PRAGMA user_version = 1;
      CREATE TABLE agents (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
        seen INTEGER NOT NULL DEFAULT 0, batch TEXT NOT NULL DEFAULT '', snapshot INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE messages (
        id INTEGER PRIMARY KEY, author TEXT NOT NULL, stamp TEXT NOT NULL, body TEXT NOT NULL,
        receipt TEXT NOT NULL UNIQUE, digest TEXT NOT NULL
      );
      CREATE TABLE mentions (target TEXT, msg INTEGER, PRIMARY KEY(target, msg));
      CREATE TABLE channel_messages (
        id INTEGER PRIMARY KEY, legacy INTEGER UNIQUE,
        stamp TEXT NOT NULL DEFAULT '2026/12/23 21:10:40',
        sender TEXT, author TEXT, icon TEXT, body TEXT
      );
      CREATE TABLE channel_deliveries (
        message INTEGER NOT NULL, target TEXT NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL,
        status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', PRIMARY KEY (message, target)
      );
      INSERT INTO channel_messages(id, sender, author, icon, body) VALUES (1, 'a', 'Vega', 'star-full', '@Pthahnix private legacy');
      INSERT INTO channel_deliveries(message, target, name, icon, status) VALUES (1, 'human', 'Pthahnix', '', 'delivered');
    `)
  } finally {
    legacyDb.close()
  }

  const history = open(t, root)
  const dmId = history.append(vega, '@Reed secret handoff', [reed])
  const pubId = history.append(owner, 'public architecture note', [], { visibility: 'public', topic: 'arch', kind: 'notice' })
  const newcomer = { id: 'newcomer-1', name: 'Newcomer', icon: 'code' }

  // Third party lin and newcomer must NEVER see legacy #1 or targeted dmId, but DO see pubId
  assert.deepEqual(history.page(lin.id).map(m => m.id), [pubId])
  assert.deepEqual(history.page(newcomer.id).map(m => m.id), [pubId])
  assert.equal(history.page(newcomer.id)[0].visibility, 'public')
  assert.equal(history.page(newcomer.id)[0].topic, 'arch')
  assert.equal(history.page(newcomer.id)[0].kind, 'notice')
  assert.deepEqual(history.page(newcomer.id)[0].deliveries, [])
  // Human sees all three; Reed sees dmId and pubId
  assert.deepEqual(history.page(owner.id).map(m => m.id), [1, dmId, pubId])
  assert.deepEqual(history.page(reed.id).map(m => m.id), [dmId, pubId])
})

test('requestId deduplicates retries and findReusable enforces scope and version boundaries', t => {
  const history = open(t)
  const firstId = history.append(owner, 'Check   schema\nversion', [vega], {
    visibility: 'public',
    topic: 'schema',
    kind: 'question',
    version: '2d4dff7',
    requestId: 'msg-req-1',
  })
  // Lost ACK retry with same requestId returns exact same ID without adding a duplicate row
  const retryId = history.append(owner, 'Check   schema\nversion', [vega], {
    visibility: 'public',
    topic: 'schema',
    kind: 'question',
    version: '2d4dff7',
    requestId: 'msg-req-1',
  })
  assert.equal(retryId, firstId)
  assert.equal(history.page().length, 1)
  // Reusing requestId with altered payload must throw
  assert.throws(() => history.append(owner, 'Different question', [vega], {
    visibility: 'public',
    topic: 'schema',
    kind: 'question',
    version: '2d4dff7',
    requestId: 'msg-req-1',
  }), /requestId conflict/)

  // Exact match (whitespace-normalized) within same visibility + topic + version reuses firstId
  const reused = history.findReusable({
    visibility: 'public',
    topic: 'schema',
    version: '2d4dff7',
    body: 'Check schema version',
    viewerId: reed.id,
  })
  assert.equal(reused?.id, firstId)

  // Different version or different topic or different visibility scope must NOT reuse
  assert.equal(history.findReusable({
    visibility: 'public', topic: 'schema', version: 'next-commit', body: 'Check schema version', viewerId: reed.id,
  }), null)
  assert.equal(history.findReusable({
    visibility: 'public', topic: 'other', version: '2d4dff7', body: 'Check schema version', viewerId: reed.id,
  }), null)
  assert.equal(history.findReusable({
    visibility: 'targeted', topic: 'schema', version: '2d4dff7', body: 'Check schema version', viewerId: reed.id,
  }), null)

  // Private targeted question must NEVER be reused by an unauthorized third party
  const privId = history.append(vega, 'Secret audit query', [reed], {
    visibility: 'targeted', topic: 'audit', kind: 'question', version: '2d4dff7',
  })
  assert.equal(history.findReusable({
    visibility: 'targeted', topic: 'audit', version: '2d4dff7', body: 'Secret audit query', viewerId: reed.id,
  })?.id, privId)
  assert.equal(history.findReusable({
    visibility: 'targeted', topic: 'audit', version: '2d4dff7', body: 'Secret audit query', viewerId: lin.id,
  }), null)
})
