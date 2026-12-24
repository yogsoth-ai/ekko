'use strict'

const { EventEmitter } = require('node:events')
const { createHash } = require('node:crypto')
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

function normalizeInput(body) {
  return String(body || '').replace(/\r\n/g, '\n').trim().replace(/\s+/gu, ' ')
}

function inputDigest(body) {
  return createHash('sha256').update(normalizeInput(body)).digest('hex')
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

const extraColumns = [
  ['visibility', "TEXT NOT NULL DEFAULT 'targeted'"],
  ['topic', "TEXT NOT NULL DEFAULT ''"],
  ['kind', "TEXT NOT NULL DEFAULT 'chat'"],
  ['request_id', "TEXT NOT NULL DEFAULT ''"],
  ['version', "TEXT NOT NULL DEFAULT ''"],
  ['input_digest', "TEXT NOT NULL DEFAULT ''"],
  ['ref_message', 'INTEGER'],
]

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
          visibility TEXT NOT NULL DEFAULT 'targeted',
          topic TEXT NOT NULL DEFAULT '',
          kind TEXT NOT NULL DEFAULT 'chat',
          request_id TEXT NOT NULL DEFAULT '',
          version TEXT NOT NULL DEFAULT '',
          input_digest TEXT NOT NULL DEFAULT '',
          ref_message INTEGER,
          CHECK (legacy IS NOT NULL OR
            (sender IS NOT NULL AND author IS NOT NULL AND icon IS NOT NULL AND body IS NOT NULL))
        );
        CREATE TABLE IF NOT EXISTS channel_deliveries (
          message INTEGER NOT NULL REFERENCES channel_messages(id),
          target TEXT NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL,
          status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (message, target)
        );
      `)
      const existingCols = new Set(db.prepare('PRAGMA table_info(channel_messages)').all().map(c => c.name))
      for (const [col, def] of extraColumns) {
        if (!existingCols.has(col)) db.exec(`ALTER TABLE channel_messages ADD COLUMN ${col} ${def}`)
      }
      db.exec(`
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

  append(author, body, targets, options = {}) {
    const visibility = options.visibility === 'public' ? 'public' : 'targeted'
    const topic = options.topic ? String(options.topic).trim() : ''
    const kind = options.kind ? String(options.kind).trim() : 'chat'
    const requestId = options.requestId ? String(options.requestId).trim() : ''
    const version = options.version ? String(options.version).trim() : ''
    const digest = options.inputDigest || inputDigest(body)
    const refMessage = options.refMessage ?? null

    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.indexLegacy()
      if (requestId) {
        const prior = this.db.prepare(`
          SELECT id, body, visibility, topic, kind, version FROM channel_messages
          WHERE sender = ? AND request_id = ?
        `).get(author.id, requestId)
        if (prior) {
          if (prior.body !== body || prior.visibility !== visibility || prior.topic !== topic ||
              prior.kind !== kind || prior.version !== version) {
            throw new Error('requestId conflict: payload mismatch')
          }
          this.db.exec('COMMIT')
          return Number(prior.id)
        }
      }
      const { lastInsertRowid: id } = this.db.prepare(`
        INSERT INTO channel_messages(
          sender, author, icon, body, visibility, topic, kind, request_id, version, input_digest, ref_message
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      `).run(author.id, author.name, author.icon, body, visibility, topic, kind, requestId, version, digest, refMessage)
      const insert = this.db.prepare(`
        INSERT INTO channel_deliveries(message, target, name, icon, status) VALUES (?,?,?,?,?)
      `)
      for (const target of targets) {
        insert.run(id, target.id, target.name, target.icon, target.id === owner.id ? 'delivered' : 'pending')
      }
      this.db.exec('COMMIT')
      return Number(id)
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  findByRequest(senderId, requestId) {
    if (!senderId || !requestId) return null
    const row = this.db.prepare(`
      SELECT id, body, visibility, topic, kind, version, ref_message
      FROM channel_messages WHERE sender = ? AND request_id = ?
    `).get(senderId, String(requestId).trim())
    return row ? { ...row } : null
  }

  findReusable({ visibility = 'public', topic = '', version = '', body = '', digest = '', viewerId = owner.id } = {}) {
    const scope = visibility === 'public' ? 'public' : 'targeted'
    const normTopic = String(topic || '').trim()
    const normVersion = String(version || '').trim()
    const keyDigest = digest || inputDigest(body)
    if (!normVersion || !keyDigest) return null
    const row = this.db.prepare(`
      SELECT id, stamp, sender, author, topic, version, visibility
      FROM channel_messages
      WHERE legacy IS NULL
        AND visibility = ?
        AND topic = ?
        AND version = ?
        AND input_digest = ?
        AND kind IN ('question', 'lookup')
        AND ref_message IS NULL
        AND (
          ? = 'human' OR visibility = 'public' OR sender = ? OR EXISTS (
            SELECT 1 FROM channel_deliveries WHERE message = channel_messages.id AND target = ?
          )
        )
      ORDER BY id DESC LIMIT 1
    `).get(scope, normTopic, normVersion, keyDigest, viewerId, viewerId, viewerId)
    return row ? { ...row } : null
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
      SELECT id, stamp, author, icon, body, legacy, visibility, topic, kind, ref_message
      FROM channel_messages
      WHERE ${filter} AND (
        ? = 'human' OR visibility = 'public' OR sender = ? OR EXISTS (
          SELECT 1 FROM channel_deliveries WHERE message = channel_messages.id AND target = ?
        )
      )
      ORDER BY id DESC LIMIT ?
    `).all(value, viewerId, viewerId, viewerId, limit).reverse()
    const deliveries = this.db.prepare(`
      SELECT name, status, reason FROM channel_deliveries WHERE message=? ORDER BY rowid
    `)
    return rows.map(({ legacy, visibility, topic, kind, ref_message, ...row }) => {
      if (legacy !== null) return this.legacyMessage(row.id, legacy)
      const item = { ...row, deliveries: deliveries.all(row.id).map(d => ({ ...d })) }
      if (visibility && visibility !== 'targeted') item.visibility = visibility
      if (topic) item.topic = topic
      if (kind && kind !== 'chat') item.kind = kind
      if (ref_message !== null && ref_message !== undefined) item.refMessage = ref_message
      return item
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

module.exports = { History, recipients, normalizeInput, inputDigest }
