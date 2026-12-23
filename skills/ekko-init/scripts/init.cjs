'use strict'

const fs = require('node:fs')
const path = require('node:path')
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

function initialize(root) {
  const channel = path.join(root, 'channel')
  fs.mkdirSync(channel, { recursive: true })
  const file = path.join(channel, 'ekko.db')
  if (!fs.existsSync(file)) createDatabase(file)
  verifyDatabase(file)

  const ignore = path.join(channel, '.gitignore')
  const rules = '/ekko.db\n/ekko.db-*\n'
  const old = fs.existsSync(ignore) ? fs.readFileSync(ignore, 'utf8') : ''
  if (!('\n' + old.replaceAll('\r\n', '\n') + '\n').includes('\n' + rules)) {
    fs.appendFileSync(ignore, (old && !old.endsWith('\n') ? '\n' : '') + rules)
  }
  return file
}

module.exports = { initialize }
