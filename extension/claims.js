'use strict'

const { createHash, randomBytes } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { mkdirSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')

const claimsSchema = `
  CREATE TABLE IF NOT EXISTS channel_claims (
    id INTEGER PRIMARY KEY,
    task_key TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL DEFAULT 'public',
    topic TEXT NOT NULL DEFAULT '',
    msg_id INTEGER,
    version INTEGER NOT NULL DEFAULT 1,
    epoch INTEGER NOT NULL DEFAULT 1,
    attempt_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'active',
    inspector_id TEXT NOT NULL DEFAULT '',
    inspector_name TEXT NOT NULL DEFAULT '',
    pid INTEGER,
    job_id TEXT NOT NULL DEFAULT '',
    out_path TEXT NOT NULL DEFAULT '',
    idempotent INTEGER NOT NULL DEFAULT 0,
    output_committed INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y/%m/%d %H:%M:%S','now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS channel_claim_requests (
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    digest TEXT NOT NULL,
    result_json TEXT NOT NULL,
    PRIMARY KEY (actor_id, request_id)
  );
`

function digestPayload(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function hydrate(row) {
  if (!row) return null
  return {
    claimId: row.id,
    taskKey: row.task_key,
    scope: row.scope,
    topic: row.topic,
    msgId: row.msg_id,
    version: row.version,
    epoch: row.epoch,
    attemptId: row.attempt_id,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    state: row.state,
    inspectorId: row.inspector_id,
    inspectorName: row.inspector_name,
    pid: row.pid,
    jobId: row.job_id,
    outPath: row.out_path,
    idempotent: Boolean(row.idempotent),
    outputCommitted: Boolean(row.output_committed),
    reason: row.reason,
    summary: row.summary,
    updatedAt: row.updated_at,
  }
}

class Claims {
  constructor(dbOrRoot) {
    if (typeof dbOrRoot === 'string') {
      this.db = new DatabaseSync(join(dbOrRoot, 'channel', 'ekko.db'))
      this.ownsDb = true
      this.db.exec('PRAGMA busy_timeout = 1000; PRAGMA journal_mode = WAL;')
    } else {
      this.db = dbOrRoot
      this.ownsDb = false
    }
    this.db.exec(claimsSchema)
  }

  get(idOrTaskKey) {
    const row = typeof idOrTaskKey === 'number'
      ? this.db.prepare('SELECT * FROM channel_claims WHERE id = ?').get(idOrTaskKey)
      : this.db.prepare('SELECT * FROM channel_claims WHERE task_key = ?').get(String(idOrTaskKey))
    return hydrate(row)
  }

  list(filter = {}) {
    const clauses = []
    const params = []
    if (filter.state) {
      clauses.push('state = ?')
      params.push(filter.state)
    }
    if (filter.topic !== undefined) {
      clauses.push('topic = ?')
      params.push(filter.topic)
    }
    if (filter.ownerId) {
      clauses.push('owner_id = ?')
      params.push(filter.ownerId)
    }
    const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : ''
    const rows = this.db.prepare('SELECT * FROM channel_claims' + where + ' ORDER BY id').all(...params)
    return rows.map(hydrate)
  }

  claim(actor, taskKey, options = {}) {
    if (!actor?.id || !actor?.name) throw Error('invalid claim actor')
    if (typeof taskKey !== 'string' || !taskKey.trim()) throw Error('taskKey is required')
    const key = taskKey.trim()
    const expectedVersion = options.expectedVersion ?? 0
    if (!Number.isInteger(expectedVersion) || expectedVersion < 0) throw Error('expectedVersion must be a non-negative integer')
    const scope = options.scope || 'public'
    const topic = options.topic || ''
    const msgId = options.msgId ?? null
    const pid = options.pid ?? null
    const jobId = options.jobId ? String(options.jobId) : ''
    const outPath = options.outPath ? String(options.outPath) : ''
    const idempotent = options.idempotent ? 1 : 0
    const requestId = options.requestId ? String(options.requestId).trim() : ''
    const digest = requestId
      ? digestPayload({ op: 'claim', taskKey: key, expectedVersion, scope, topic, msgId, pid, jobId, outPath, idempotent })
      : ''

    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (requestId) {
        const prior = this.db.prepare(
          'SELECT digest, result_json FROM channel_claim_requests WHERE actor_id = ? AND request_id = ?'
        ).get(actor.id, requestId)
        if (prior) {
          if (prior.digest !== digest) throw Error('requestId conflict: payload mismatch')
          this.db.exec('COMMIT')
          return JSON.parse(prior.result_json)
        }
      }
      const existing = this.db.prepare('SELECT * FROM channel_claims WHERE task_key = ?').get(key)
      let result
      if (!existing) {
        if (expectedVersion !== 0) throw Error('version mismatch: expected ' + expectedVersion + ', actual 0')
        const attemptId = randomBytes(12).toString('hex')
        const { lastInsertRowid: id } = this.db.prepare(`
          INSERT INTO channel_claims(
            task_key, scope, topic, msg_id, version, epoch, attempt_id,
            owner_id, owner_name, state, pid, job_id, out_path, idempotent
          ) VALUES (?, ?, ?, ?, 1, 1, ?, ?, ?, 'active', ?, ?, ?, ?)
        `).run(key, scope, topic, msgId, attemptId, actor.id, actor.name, pid, jobId, outPath, idempotent)
        result = this.get(Number(id))
      } else {
        if (existing.state !== 'open') {
          throw Error('task already claimed: ' + key + ' (' + existing.state + ' by ' + existing.owner_name + ')')
        }
        if (existing.version !== expectedVersion) {
          throw Error('version mismatch: expected ' + expectedVersion + ', actual ' + existing.version)
        }
        const nextVersion = existing.version + 1
        const nextEpoch = existing.epoch + 1
        const attemptId = randomBytes(12).toString('hex')
        this.db.prepare(`
          UPDATE channel_claims
          SET scope = ?, topic = ?, msg_id = ?, version = ?, epoch = ?, attempt_id = ?,
              owner_id = ?, owner_name = ?, state = 'active',
              inspector_id = '', inspector_name = '',
              pid = ?, job_id = ?, out_path = ?, idempotent = ?,
              output_committed = 0, reason = '',
              updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
          WHERE id = ? AND version = ?
        `).run(scope, topic, msgId, nextVersion, nextEpoch, attemptId, actor.id, actor.name, pid, jobId, outPath, idempotent, existing.id, expectedVersion)
        result = this.get(existing.id)
      }
      if (requestId) {
        this.db.prepare(
          'INSERT INTO channel_claim_requests(actor_id, request_id, digest, result_json) VALUES (?, ?, ?, ?)'
        ).run(actor.id, requestId, digest, JSON.stringify(result))
      }
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  markSuspect(idOrTaskKey, reason = 'owner_offline') {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.get(idOrTaskKey)
      if (!existing) throw Error('unknown claim')
      if (existing.state === 'done' || existing.state === 'open') {
        this.db.exec('COMMIT')
        return existing
      }
      if (existing.state === 'active') {
        this.db.prepare(`
          UPDATE channel_claims
          SET state = 'suspect', reason = ?, inspector_id = '', inspector_name = '',
              updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
          WHERE id = ? AND state = 'active'
        `).run(String(reason || 'owner_offline'), existing.claimId)
      }
      const updated = this.get(existing.claimId)
      this.db.exec('COMMIT')
      return updated
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  markOwnerOffline(ownerId, reason = 'session_closed') {
    if (!ownerId) return []
    const text = String(reason || 'session_closed')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const activeIds = this.db.prepare(
        'SELECT id FROM channel_claims WHERE owner_id = ? AND state = ?'
      ).all(ownerId, 'active').map(r => r.id)
      const inspectIds = this.db.prepare(
        'SELECT id FROM channel_claims WHERE inspector_id = ? AND state = ?'
      ).all(ownerId, 'inspecting').map(r => r.id)
      if (activeIds.length) {
        this.db.prepare(`
          UPDATE channel_claims
          SET state = 'suspect', reason = ?, inspector_id = '', inspector_name = '',
              updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
          WHERE owner_id = ? AND state = 'active'
        `).run(text, ownerId)
      }
      if (inspectIds.length) {
        this.db.prepare(`
          UPDATE channel_claims
          SET state = 'suspect', reason = ?, inspector_id = '', inspector_name = '',
              updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
          WHERE inspector_id = ? AND state = 'inspecting'
        `).run('inspector_offline:' + text, ownerId)
      }
      const changed = [...new Set([...activeIds, ...inspectIds])].map(id => this.get(id))
      this.db.exec('COMMIT')
      return changed
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  acquireInspect(actor, idOrTaskKey, options = {}) {
    if (!actor?.id || !actor?.name) throw Error('invalid inspector actor')
    const requestId = options.requestId ? String(options.requestId).trim() : ''
    const digest = requestId
      ? digestPayload({ op: 'inspect', target: idOrTaskKey })
      : ''

    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (requestId) {
        const prior = this.db.prepare(
          'SELECT digest, result_json FROM channel_claim_requests WHERE actor_id = ? AND request_id = ?'
        ).get(actor.id, requestId)
        if (prior) {
          if (prior.digest !== digest) throw Error('requestId conflict: payload mismatch')
          this.db.exec('COMMIT')
          return JSON.parse(prior.result_json)
        }
      }
      const existing = this.get(idOrTaskKey)
      if (!existing) throw Error('unknown claim')
      if (existing.state === 'inspecting') {
        if (existing.inspectorId === actor.id) {
          this.db.exec('COMMIT')
          return existing
        }
        throw Error('claim already being inspected by ' + existing.inspectorName)
      }
      if (existing.state !== 'suspect') {
        throw Error('claim is not suspect: ' + existing.state)
      }
      const res = this.db.prepare(`
        UPDATE channel_claims
        SET state = 'inspecting', inspector_id = ?, inspector_name = ?,
            updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
        WHERE id = ? AND state = 'suspect'
      `).run(actor.id, actor.name, existing.claimId)
      if (res.changes !== 1) throw Error('inspect lock contention')
      const updated = this.get(existing.claimId)
      if (requestId) {
        this.db.prepare(
          'INSERT INTO channel_claim_requests(actor_id, request_id, digest, result_json) VALUES (?, ?, ?, ?)'
        ).run(actor.id, requestId, digest, JSON.stringify(updated))
      }
      this.db.exec('COMMIT')
      return updated
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  reconcile(actor, idOrTaskKey, observation = {}) {
    if (!actor?.id || !actor?.name) throw Error('invalid reconcile actor')
    const jobState = observation.jobState
    const validStates = ['unknown', 'running', 'succeeded', 'dead', 'failed', 'never_started']
    if (!validStates.includes(jobState)) throw Error('invalid jobState: ' + jobState)

    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.get(idOrTaskKey)
      if (!existing) throw Error('unknown claim')
      if (existing.state !== 'inspecting') throw Error('claim must be inspecting before reconcile: ' + existing.state)
      if (actor.id !== 'human' && existing.inspectorId !== actor.id) {
        throw Error('only active inspector ' + existing.inspectorName + ' may reconcile')
      }
      if (observation.attemptId && observation.attemptId !== existing.attemptId) {
        throw Error('stale attemptId: expected ' + existing.attemptId)
      }
      if (observation.epoch !== undefined && observation.epoch !== existing.epoch) {
        throw Error('stale epoch: expected ' + existing.epoch)
      }

      if (jobState === 'succeeded') {
        if (!observation.outputCommitted) throw Error('succeeded job requires outputCommitted evidence')
        this.db.prepare(`
          UPDATE channel_claims
          SET state = 'done', output_committed = 1,
              inspector_id = '', inspector_name = '',
              reason = 'reconciled_succeeded', summary = ?,
              updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
          WHERE id = ? AND epoch = ?
        `).run(String(observation.summary || 'verified_complete'), existing.claimId, existing.epoch)
        const claim = this.get(existing.claimId)
        this.db.exec('COMMIT')
        return { decision: 'completed', claim }
      }

      if (jobState === 'running' || jobState === 'unknown') {
        if (!existing.idempotent || jobState === 'running') {
          this.db.prepare(`
            UPDATE channel_claims
            SET state = 'suspect', inspector_id = '', inspector_name = '',
                reason = ?,
                updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
            WHERE id = ? AND epoch = ?
          `).run('hold:' + jobState, existing.claimId, existing.epoch)
          const claim = this.get(existing.claimId)
          this.db.exec('COMMIT')
          return { decision: 'hold', claim }
        }
      }

      if (jobState === 'failed' && observation.partialOutput && !observation.cleaned) {
        this.db.prepare(`
          UPDATE channel_claims
          SET state = 'suspect', inspector_id = '', inspector_name = '',
              reason = 'hold:partial_output_uncleaned',
              updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
          WHERE id = ? AND epoch = ?
        `).run(existing.claimId, existing.epoch)
        const claim = this.get(existing.claimId)
        this.db.exec('COMMIT')
        return { decision: 'hold', claim }
      }

      if (!existing.idempotent && !observation.sessionExited) {
        throw Error('missing sessionExited evidence for non-idempotent takeover')
      }
      if (observation.outputCommitted) {
        throw Error('cannot reopen or take over when outputCommitted is true')
      }

      const nextVersion = existing.version + 1
      const nextEpoch = existing.epoch + 1
      if (observation.takeover) {
        const attemptId = randomBytes(12).toString('hex')
        this.db.prepare(`
          UPDATE channel_claims
          SET version = ?, epoch = ?, attempt_id = ?,
              owner_id = ?, owner_name = ?, state = 'active',
              inspector_id = '', inspector_name = '',
              pid = ?, job_id = ?, out_path = ?,
              output_committed = 0, reason = ?,
              updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
          WHERE id = ? AND version = ? AND epoch = ?
        `).run(
          nextVersion, nextEpoch, attemptId,
          actor.id, actor.name,
          observation.pid ?? null,
          observation.jobId ? String(observation.jobId) : '',
          observation.outPath ? String(observation.outPath) : existing.outPath,
          'reconciled_takeover:' + jobState,
          existing.claimId, existing.version, existing.epoch
        )
        const claim = this.get(existing.claimId)
        this.db.exec('COMMIT')
        return { decision: 'taken_over', claim }
      }

      this.db.prepare(`
        UPDATE channel_claims
        SET version = ?, epoch = ?, state = 'open',
            inspector_id = '', inspector_name = '',
            pid = NULL, job_id = '',
            reason = ?,
            updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
        WHERE id = ? AND version = ? AND epoch = ?
      `).run(nextVersion, nextEpoch, 'reconciled_reopen:' + jobState, existing.claimId, existing.version, existing.epoch)
      const claim = this.get(existing.claimId)
      this.db.exec('COMMIT')
      return { decision: 'reopened', claim }
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  complete(actor, idOrTaskKey, options = {}) {
    if (!actor?.id) throw Error('invalid complete actor')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.get(idOrTaskKey)
      if (!existing) throw Error('unknown claim')
      if (existing.state !== 'active') throw Error('claim is not active: ' + existing.state)
      if (existing.ownerId !== actor.id) throw Error('stale owner: owned by ' + existing.ownerName)
      if (options.epoch !== undefined && options.epoch !== existing.epoch) {
        throw Error('stale epoch: expected ' + existing.epoch)
      }
      if (options.attemptId !== undefined && options.attemptId !== existing.attemptId) {
        throw Error('stale attemptId: expected ' + existing.attemptId)
      }
      this.db.prepare(`
        UPDATE channel_claims
        SET state = 'done',
            output_committed = ?,
            msg_id = COALESCE(?, msg_id),
            summary = ?,
            reason = 'completed',
            updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
        WHERE id = ? AND epoch = ?
      `).run(
        options.outputCommitted === false ? 0 : 1,
        options.msgId ?? null,
        String(options.summary || ''),
        existing.claimId,
        existing.epoch
      )
      const claim = this.get(existing.claimId)
      this.db.exec('COMMIT')
      return claim
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  commitFenced(actor, idOrTaskKey, expectedEpoch, outPath, content) {
    if (!actor?.id) throw Error('invalid actor')
    if (!Number.isInteger(expectedEpoch) || expectedEpoch < 1) throw Error('invalid expectedEpoch')
    if (typeof outPath !== 'string' || !outPath.trim()) throw Error('outPath is required')
    const tmpPath = outPath + '.epoch-' + expectedEpoch + '.tmp'
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(tmpPath, content)

    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.get(idOrTaskKey)
      if (!existing) throw Error('unknown claim')
      if (existing.state !== 'active') throw Error('claim is not active: ' + existing.state)
      if (existing.ownerId !== actor.id) throw Error('stale owner: owned by ' + existing.ownerName)
      if (existing.epoch !== expectedEpoch) throw Error('stale epoch: expected ' + existing.epoch)
      renameSync(tmpPath, outPath)
      this.db.prepare(`
        UPDATE channel_claims
        SET out_path = ?, output_committed = 1,
            updated_at = strftime('%Y/%m/%d %H:%M:%S','now','localtime')
        WHERE id = ? AND epoch = ?
      `).run(outPath, existing.claimId, expectedEpoch)
      const updated = this.get(existing.claimId)
      this.db.exec('COMMIT')
      return updated
    } catch (error) {
      this.db.exec('ROLLBACK')
      rmSync(tmpPath, { force: true })
      throw error
    }
  }

  close() {
    if (this.ownsDb) this.db.close()
  }
}

module.exports = { Claims, digestPayload }
