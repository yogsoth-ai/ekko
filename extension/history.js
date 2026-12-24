'use strict'

const { EventEmitter } = require('node:events')
const { statSync } = require('node:fs')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const owner = { id: 'human', name: 'Pthahnix', icon: '' }

const { mentions } = require('./media/mentions')

function recipients(body, senderId, agents) {
  const byName = new Map([...agents, owner].map(agent => [agent.name, agent]))
  const targets = new Map()
  for (const [token] of mentions(body)) {
    const name = token.slice(1).replace(/\.+$/, '')
    const target = byName.get(name)
    if (!target || token[0] !== '@') throw new Error('unknown recipient ' + token)
    if (target.id === senderId) throw new Error('cannot address yourself')
    targets.set(target.id, target)
  }
  return targets.size ? [...targets.values()] : agents.filter(agent => agent.id !== senderId)
}

// Empty ekko-init marker files must also open in the Go CLI (internal/chat/database.go).
const goSchema = `
  PRAGMA application_id = 0x454b4b4f;
  PRAGMA user_version = 1;
  CREATE TABLE agents (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
    seen INTEGER NOT NULL DEFAULT 0, batch TEXT NOT NULL DEFAULT '', snapshot INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX active_agent_names ON agents(name) WHERE active = 1;
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY, author TEXT NOT NULL REFERENCES agents(id),
    stamp TEXT NOT NULL, body TEXT NOT NULL, receipt TEXT NOT NULL UNIQUE, digest TEXT NOT NULL
  );
  CREATE TABLE mentions (
    target TEXT REFERENCES agents(id), msg INTEGER REFERENCES messages(id), PRIMARY KEY(target, msg)
  );
`

class History extends EventEmitter {
  constructor(root) {
    super()
    const file = join(root, 'channel', 'ekko.db')
    const empty = statSync(file).size === 0
    const db = this.db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA busy_timeout = 1000; BEGIN IMMEDIATE')
      const { application_id } = db.prepare('PRAGMA application_id').get()
      const { user_version } = db.prepare('PRAGMA user_version').get()
      if (empty && application_id === 0 && user_version === 0) db.exec(goSchema)
      else if (application_id !== 0x454b4b4f) throw new Error('not an Ekko database')
      else if (user_version !== 1) throw new Error('unsupported Ekko schema version ' + user_version)
      db.exec(`
        CREATE TABLE IF NOT EXISTS channel_messages (
          id INTEGER PRIMARY KEY, legacy INTEGER UNIQUE,
          stamp TEXT NOT NULL DEFAULT (strftime('%Y/%m/%d %H:%M:%S','now','localtime')),
          sender TEXT, author TEXT, icon TEXT, body TEXT,
          CHECK (legacy IS NOT NULL OR
            (sender IS NOT NULL AND author IS NOT NULL AND icon IS NOT NULL AND body IS NOT NULL))
        );
        CREATE TABLE IF NOT EXISTS channel_deliveries (
          message INTEGER NOT NULL REFERENCES channel_messages(id),
          target TEXT NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL,
          status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (message, target)
        );
        COMMIT;
        PRAGMA journal_mode = WAL;
      `)
    } catch (error) {
      db.close()
      throw error
    }
  }

  // Reserve a spot in the timeline for each new Go post. Keep its body and mentions in v1.
  indexLegacy() {
    this.db.exec(`
      INSERT INTO channel_messages(legacy)
      SELECT id FROM messages
      WHERE id > COALESCE((SELECT max(legacy) FROM channel_messages), 0)
      ORDER BY id
    `)
  }

  append(author, body, targets) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.indexLegacy()
      const { lastInsertRowid: id } = this.db.prepare(`
        INSERT INTO channel_messages(sender, author, icon, body) VALUES (?,?,?,?)
      `).run(author.id, author.name, author.icon, body)
      const insert = this.db.prepare(`
        INSERT INTO channel_deliveries(message, target, name, icon, status) VALUES (?,?,?,?,?)
      `)
      for (const target of targets) {
        insert.run(id, target.id, target.name, target.icon, target.id === owner.id ? 'delivered' : 'pending')
      }
      this.db.exec('COMMIT')
      return id
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  update(id, targetId, status, reason = '') {
    const { changes } = this.db.prepare(`
      UPDATE channel_deliveries SET status=?, reason=? WHERE message=? AND target=?
        AND (status <> ? OR reason <> ?)
    `).run(status, reason, id, targetId, status, reason)
    if (changes) this.emit('receipt', id)
  }

  page(viewerId = owner.id, before = Number.MAX_SAFE_INTEGER, limit = 60) {
    if (viewerId === owner.id) this.indexLegacy()
    return this.#read(viewerId, 'id < ?', before, limit)
  }

  byIds(viewerId, ids) {
    if (!ids.length) return []
    return this.#read(viewerId, 'id IN (SELECT value FROM json_each(?))', JSON.stringify(ids), ids.length)
  }

  #read(viewerId, filter, value, limit) {
    const rows = this.db.prepare(`
      SELECT id, stamp, author, icon, body, legacy FROM channel_messages
      WHERE ${filter} AND (? = 'human' OR sender = ? OR EXISTS (
        SELECT 1 FROM channel_deliveries WHERE message = channel_messages.id AND target = ?
      ))
      ORDER BY id DESC LIMIT ?
    `).all(value, viewerId, viewerId, viewerId, limit).reverse()
    const deliveries = this.db.prepare(`
      SELECT name, status, reason FROM channel_deliveries WHERE message=? ORDER BY rowid
    `)
    return rows.map(({ legacy, ...row }) => {
      if (legacy !== null) return this.legacyMessage(row.id, legacy)
      return { ...row, deliveries: deliveries.all(row.id).map(d => ({ ...d })) }
    })
  }

  legacyMessage(id, legacy) {
    const message = this.db.prepare(`
      SELECT stamp, name AS author, body FROM messages JOIN agents ON agents.id = messages.author
      WHERE messages.id = ?
    `).get(legacy)
    const targets = this.db.prepare(`
      SELECT name FROM mentions JOIN agents ON agents.id = mentions.target WHERE msg = ?
    `).all(legacy)
    const deliveries = targets.map(({ name }) => ({ name, status: '旧版提及', reason: '' }))
    return { id, ...message, icon: '', deliveries }
  }

  close() {
    this.db.close()
  }
}

module.exports = { History, recipients }
