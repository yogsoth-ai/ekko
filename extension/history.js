'use strict'

const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const owner = { id: 'human', name: 'Pthahnix', icon: '' }

function* mentions(body) {
  let fence = ''
  for (const line of body.split('\n')) {
    const marker = line.trimStart().match(/^`{3,}|^~{3,}/)?.[0]
    if (fence) {
      if (marker?.startsWith(fence)) fence = ''
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    const prose = line.replace(/`[^`]*`/g, ' ').replace(/[\w.+-]+@[\w.-]+\.[\w-]+/g, ' ')
    yield* prose.matchAll(/[@＠][^\s,;:!?()\[\]{}<>，。；：！？（）【】、‘’“”"'`]*/gu)
  }
}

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

class History {
  constructor(root) {
    this.db = new DatabaseSync(join(root, 'channel', 'ekko.db'))
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS channel_messages (
        id INTEGER PRIMARY KEY,
        stamp TEXT NOT NULL DEFAULT (strftime('%Y/%m/%d %H:%M:%S','now','localtime')),
        sender TEXT NOT NULL, author TEXT NOT NULL, icon TEXT NOT NULL, body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS channel_deliveries (
        message INTEGER NOT NULL REFERENCES channel_messages(id),
        target TEXT NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL,
        status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (message, target)
      );
    `)
  }

  append(author, body, targets) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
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
    this.db.prepare(`
      UPDATE channel_deliveries SET status=?, reason=? WHERE message=? AND target=?
    `).run(status, reason, id, targetId)
  }

  page(viewerId = owner.id, before = Number.MAX_SAFE_INTEGER, limit = 60) {
    const rows = this.db.prepare(`
      SELECT id, stamp, author, icon, body FROM channel_messages
      WHERE id < ? AND (? = 'human' OR sender = ? OR EXISTS (
        SELECT 1 FROM channel_deliveries WHERE message = channel_messages.id AND target = ?
      ))
      ORDER BY id DESC LIMIT ?
    `).all(before, viewerId, viewerId, viewerId, limit).reverse()
    const deliveries = this.db.prepare(`
      SELECT name, status, reason FROM channel_deliveries WHERE message=? ORDER BY rowid
    `)
    return rows.map(row => ({ ...row, deliveries: deliveries.all(row.id).map(d => ({ ...d })) }))
  }

  close() {
    this.db.close()
  }
}

module.exports = { History, recipients }
