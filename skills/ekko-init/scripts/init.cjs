'use strict'

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')

// Shared disk format from internal/chat/database.go. The skill runs independently of the Go CLI.
const schema = `
CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  seen INTEGER NOT NULL DEFAULT 0,
  batch TEXT NOT NULL DEFAULT '',
  snapshot INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX active_agent_names ON agents(name) WHERE active = 1;

CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  author TEXT NOT NULL REFERENCES agents(id),
  stamp TEXT NOT NULL,
  body TEXT NOT NULL,
  receipt TEXT NOT NULL UNIQUE,
  digest TEXT NOT NULL
);

CREATE TABLE mentions (
  target TEXT REFERENCES agents(id),
  msg INTEGER REFERENCES messages(id),
  PRIMARY KEY(target, msg)
);
`

function createDatabase(file) {
  // Publish only a complete database, and never replace another initializer's file.
  const temp = fs.mkdtempSync(path.join(path.dirname(file), '.ekko-'))
  try {
    const source = path.join(temp, 'ekko.db')
    const db = new DatabaseSync(source)
    try {
      db.exec('BEGIN;' + schema + 'PRAGMA application_id=0x454b4b4f; PRAGMA user_version=1; COMMIT;')
      db.exec('PRAGMA journal_mode=WAL')
    } finally {
      db.close()
    }
    try {
      fs.linkSync(source, file)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

function verifyDatabase(file) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    if (db.prepare('PRAGMA application_id').get().application_id !== 0x454b4b4f) {
      throw new Error('Not an Ekko database: ' + file)
    }
    const version = db.prepare('PRAGMA user_version').get().user_version
    if (version !== 1) throw new Error('Unsupported Ekko schema version ' + version)
    db.prepare('SELECT id, name, active, seen, batch, snapshot FROM agents LIMIT 0')
    db.prepare('SELECT id, author, stamp, body, receipt, digest FROM messages LIMIT 0')
    db.prepare('SELECT target, msg FROM mentions LIMIT 0')
  } finally {
    db.close()
  }
}

function regularFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.nlink !== 1)) {
    throw new Error('Expected an unlinked regular file: ' + file)
  }
  return Boolean(stat)
}

function inspectProject(root) {
  if (!root || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Expected an existing project directory: ' + root)
  }
  root = fs.realpathSync.native(root)
  if (path.parse(root).root === root) throw new Error('Choose a project directory below the drive root')
  const channel = path.join(root, 'channel')
  const stat = fs.lstatSync(channel, { throwIfNoEntry: false })
  if (stat && !stat.isDirectory()) throw new Error('Expected a local directory: ' + channel)
  const file = path.join(channel, 'ekko.db')
  const ignore = path.join(channel, '.gitignore')
  regularFile(ignore)
  const found = regularFile(file)
  for (const suffix of ['-wal', '-shm', '-journal']) {
    if (regularFile(file + suffix) && !found) throw new Error('Unexpected file: ' + file + suffix)
  }
  if (found) verifyDatabase(file)
  return { channel, file, ignore, found }
}

function initialize(root) {
  const { channel, file, ignore, found } = inspectProject(root)
  if (!fs.existsSync(channel)) fs.mkdirSync(channel)
  const rules = '/ekko.db\n/ekko.db-*\n'
  const old = fs.existsSync(ignore) ? fs.readFileSync(ignore, 'utf8') : ''
  if (!('\n' + old.replaceAll('\r\n', '\n') + '\n').includes('\n' + rules)) {
    fs.appendFileSync(ignore, (old && !old.endsWith('\n') ? '\n' : '') + rules)
  }
  if (!found) {
    createDatabase(file)
    verifyDatabase(file)
  }
  return file
}

const asset = 'ekko-win32-x64.vsix'
const release = 'https://github.com/yogsoth-ai/ekko/releases/download/v2.0.0/'

async function bootstrap({ root, from }, { install, request = fetch }) {
  inspectProject(root)
  async function read(name) {
    if (from !== undefined) return fs.readFileSync(path.join(from, name))
    const response = await request(release + name, { signal: AbortSignal.timeout(120000) })
    if (!response.ok) throw new Error('Download failed: HTTP ' + response.status + ' ' + release + name)
    return Buffer.from(await response.arrayBuffer())
  }
  const sums = (await read('SHA256SUMS')).toString('utf8')
  const entries = sums.split(/\r?\n/).filter(line => line.endsWith('  ' + asset))
  if (entries.length !== 1 || !/^[a-fA-F0-9]{64}  \S+$/.test(entries[0])) {
    throw new Error('Expected one SHA256SUMS entry for ' + asset)
  }
  const bytes = await read(asset)
  const hash = createHash('sha256').update(bytes).digest('hex')
  if (hash !== entries[0].slice(0, 64).toLowerCase()) {
    throw new Error('SHA256 mismatch for ' + asset)
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-install-'))
  try {
    const vsix = path.join(temp, asset)
    fs.writeFileSync(vsix, bytes, { flag: 'wx' })
    await install(vsix)
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
  return initialize(root)
}

module.exports = { initialize, bootstrap }
