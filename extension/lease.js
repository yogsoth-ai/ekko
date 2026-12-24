'use strict'

const { createHash } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')

function defaultIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function codedError(code, message) {
  return Object.assign(new Error(message), { code })
}

function requestDigest(parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

class LeaseStore {
  constructor(dbOrPath, { isAlive = defaultIsAlive } = {}) {
    this.ownsDb = typeof dbOrPath === 'string'
    this.db = this.ownsDb ? new DatabaseSync(dbOrPath) : dbOrPath
    this.isAlive = isAlive
    this.db.exec(`
      PRAGMA busy_timeout = 1000;
      CREATE TABLE IF NOT EXISTS task_leases (
        task_id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        session_id TEXT NOT NULL,
        pty_pid INTEGER NOT NULL,
        state TEXT NOT NULL,
        closing INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y/%m/%d %H:%M:%S','now','localtime'))
      );
      CREATE TABLE IF NOT EXISTS lease_requests (
        request_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        digest TEXT NOT NULL,
        result TEXT NOT NULL,
        PRIMARY KEY (request_id, session_id)
      );
    `)
  }

  _withTx(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      try { this.db.exec('ROLLBACK') } catch {}
      throw error
    }
  }

  _checkIdempotent(requestId, sessionId, digest) {
    if (!requestId) return null
    const row = this.db.prepare(
      'SELECT digest, result FROM lease_requests WHERE request_id = ? AND session_id = ?'
    ).get(requestId, sessionId)
    if (!row) return null
    if (row.digest !== digest) {
      throw codedError('ERR_REQUEST_CONFLICT', 'request_id already used for a different lease operation')
    }
    return { ...JSON.parse(row.result), idempotentReplay: true }
  }

  _saveIdempotent(requestId, sessionId, digest, result) {
    if (!requestId) return
    this.db.prepare(
      'INSERT INTO lease_requests(request_id, session_id, digest, result) VALUES (?,?,?,?)'
    ).run(requestId, sessionId, digest, JSON.stringify(result))
  }

  claim({ taskId, expectedVersion = 0, sessionId, ptyPid, requestId = '', forceAfterDeadCheck = false }) {
    if (!taskId || !sessionId) throw codedError('ERR_INVALID', 'taskId and sessionId are required')
    if (!Number.isInteger(expectedVersion) || expectedVersion < 0) throw codedError('ERR_INVALID', 'invalid expectedVersion')
    if (!Number.isInteger(ptyPid) || ptyPid <= 0) throw codedError('ERR_INVALID', 'valid ptyPid is required')

    const digest = requestDigest(['claim', taskId, expectedVersion, sessionId, ptyPid, !!forceAfterDeadCheck])
    return this._withTx(() => {
      const replay = this._checkIdempotent(requestId, sessionId, digest)
      if (replay) return replay

      const row = this.db.prepare('SELECT * FROM task_leases WHERE task_id = ?').get(taskId)
      if (!row) {
        if (expectedVersion !== 0) {
          throw codedError('ERR_VERSION_MISMATCH', 'expected version 0 for unclaimed task')
        }
        this.db.prepare(
          'INSERT INTO task_leases(task_id, version, session_id, pty_pid, state, closing) VALUES (?,1,?,?,?,0)'
        ).run(taskId, sessionId, ptyPid, 'active')
        const result = { taskId, version: 1, sessionId, ptyPid, state: 'active', closing: false }
        this._saveIdempotent(requestId, sessionId, digest, result)
        return result
      }

      if (row.version !== expectedVersion) {
        throw codedError('ERR_VERSION_MISMATCH', `stale task version: expected ${expectedVersion}, actual ${row.version}`)
      }

      if (row.state === 'active' && row.session_id !== sessionId) {
        if (this.isAlive(row.pty_pid)) {
          throw codedError('ERR_PTY_ALIVE', `holder PTY ${row.pty_pid} is still alive; verify external jobs and close before reassigning`)
        }
        if (!forceAfterDeadCheck) {
          throw codedError('ERR_VERIFY_REQUIRED', 'holder PTY exited without release; verify external jobs and pass forceAfterDeadCheck')
        }
      }

      const nextVersion = row.version + 1
      this.db.prepare(
        `UPDATE task_leases
         SET version = ?, session_id = ?, pty_pid = ?, state = 'active', closing = 0,
             updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
         WHERE task_id = ? AND version = ?`
      ).run(nextVersion, sessionId, ptyPid, taskId, expectedVersion)
      const result = { taskId, version: nextVersion, sessionId, ptyPid, state: 'active', closing: false }
      this._saveIdempotent(requestId, sessionId, digest, result)
      return result
    })
  }

  markClosing(taskId, sessionId) {
    return this._withTx(() => {
      const row = this.db.prepare('SELECT * FROM task_leases WHERE task_id = ?').get(taskId)
      if (!row || row.session_id !== sessionId || row.state !== 'active') return null
      this.db.prepare('UPDATE task_leases SET closing = 1 WHERE task_id = ?').run(taskId)
      return { taskId, version: row.version, sessionId, ptyPid: row.pty_pid, state: row.state, closing: true }
    })
  }

  release({ taskId, sessionId, expectedVersion, requestId = '' }) {
    if (!taskId || !sessionId) throw codedError('ERR_INVALID', 'taskId and sessionId are required')
    const digest = requestDigest(['release', taskId, expectedVersion, sessionId])
    return this._withTx(() => {
      const replay = this._checkIdempotent(requestId, sessionId, digest)
      if (replay) return replay

      const row = this.db.prepare('SELECT * FROM task_leases WHERE task_id = ?').get(taskId)
      if (!row) throw codedError('ERR_NOT_FOUND', 'lease not found')
      if (row.session_id !== sessionId) throw codedError('ERR_NOT_OWNER', 'only the lease holder can release')
      if (expectedVersion !== undefined && row.version !== expectedVersion) {
        throw codedError('ERR_VERSION_MISMATCH', `stale task version: expected ${expectedVersion}, actual ${row.version}`)
      }
      const nextVersion = row.version + 1
      this.db.prepare(
        `UPDATE task_leases
         SET version = ?, state = 'released', closing = 0,
             updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
         WHERE task_id = ?`
      ).run(nextVersion, taskId)
      const result = { taskId, version: nextVersion, sessionId, ptyPid: row.pty_pid, state: 'released', closing: false }
      this._saveIdempotent(requestId, sessionId, digest, result)
      return result
    })
  }

  get(taskId) {
    const row = this.db.prepare('SELECT * FROM task_leases WHERE task_id = ?').get(taskId)
    if (!row) return null
    return {
      taskId: row.task_id,
      version: row.version,
      sessionId: row.session_id,
      ptyPid: row.pty_pid,
      state: row.state,
      closing: !!row.closing,
      ptyAlive: row.state === 'active' ? this.isAlive(row.pty_pid) : false,
      updatedAt: row.updated_at
    }
  }

  list() {
    return this.db.prepare('SELECT task_id FROM task_leases ORDER BY task_id').all().map(r => this.get(r.task_id))
  }

  close() {
    if (this.ownsDb) this.db.close()
  }
}

module.exports = { LeaseStore, defaultIsAlive }
