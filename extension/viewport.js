'use strict'

function clamp(cols, rows) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows)) return null
  return {
    cols: Math.min(500, Math.max(10, cols)),
    rows: Math.min(240, Math.max(3, rows))
  }
}

class ViewportArbiter {
  constructor() {
    this.sessions = new Map()
  }

  _entry(sessionId) {
    let entry = this.sessions.get(sessionId)
    if (!entry) {
      entry = { ownerId: null, viewers: new Map() }
      this.sessions.set(sessionId, entry)
    }
    return entry
  }

  attach(sessionId, viewerId, { cols, rows, kind = 'client', focus = false } = {}) {
    if (!sessionId || !viewerId) throw new Error('sessionId and viewerId are required')
    const entry = this._entry(sessionId)
    const dims = clamp(cols, rows)
    const prev = entry.viewers.get(viewerId)
    entry.viewers.set(viewerId, { kind, dims: dims || prev?.dims || null })
    if (!entry.ownerId || focus) entry.ownerId = viewerId
    const applied = entry.ownerId === viewerId ? entry.viewers.get(viewerId).dims : null
    return { ownerId: entry.ownerId, applied }
  }

  focus(sessionId, viewerId) {
    const entry = this.sessions.get(sessionId)
    if (!entry || !entry.viewers.has(viewerId)) return { ownerId: entry?.ownerId || null, applied: null }
    entry.ownerId = viewerId
    return { ownerId: viewerId, applied: entry.viewers.get(viewerId).dims }
  }

  resize(sessionId, viewerId, cols, rows) {
    const entry = this.sessions.get(sessionId)
    if (!entry || !entry.viewers.has(viewerId)) return { ownerId: entry?.ownerId || null, applied: null, ignored: true }
    const dims = clamp(cols, rows)
    if (!dims) return { ownerId: entry.ownerId, applied: null, ignored: true }
    entry.viewers.get(viewerId).dims = dims
    if (entry.ownerId !== viewerId) return { ownerId: entry.ownerId, applied: null, ignored: true }
    return { ownerId: entry.ownerId, applied: dims, ignored: false }
  }

  detach(sessionId, viewerId) {
    const entry = this.sessions.get(sessionId)
    if (!entry || !entry.viewers.delete(viewerId)) return { ownerId: entry?.ownerId || null, applied: null }
    if (!entry.viewers.size) {
      this.sessions.delete(sessionId)
      return { ownerId: null, applied: null }
    }
    if (entry.ownerId === viewerId) {
      const [nextId, next] = entry.viewers.entries().next().value
      entry.ownerId = nextId
      return { ownerId: nextId, applied: next.dims }
    }
    return { ownerId: entry.ownerId, applied: null }
  }

  detachViewer(viewerId) {
    const changes = []
    for (const sessionId of [...this.sessions.keys()]) {
      const entry = this.sessions.get(sessionId)
      if (!entry?.viewers.has(viewerId)) continue
      const res = this.detach(sessionId, viewerId)
      changes.push({ sessionId, ...res })
    }
    return changes
  }

  clearSession(sessionId) {
    this.sessions.delete(sessionId)
  }

  inspect(sessionId) {
    const entry = this.sessions.get(sessionId)
    if (!entry) return { ownerId: null, viewers: [] }
    return {
      ownerId: entry.ownerId,
      viewers: [...entry.viewers.entries()].map(([id, info]) => ({ id, kind: info.kind, dims: info.dims }))
    }
  }
}

module.exports = { ViewportArbiter, clamp }
