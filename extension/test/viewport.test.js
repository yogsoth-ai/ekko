'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { ViewportArbiter, clamp } = require('../viewport')

test('clamps extreme terminal sizes and rejects non-integers', () => {
  assert.deepEqual(clamp(4, 1), { cols: 10, rows: 3 })
  assert.deepEqual(clamp(999, 500), { cols: 500, rows: 240 })
  assert.equal(clamp(80.5, 24), null)
})

test('blocks competing resizes from secondary viewers until explicit focus or owner detach', () => {
  const arbiter = new ViewportArbiter()
  const first = arbiter.attach('sess-1', 'vscode-tab', { cols: 140, rows: 40, kind: 'vscode' })
  assert.deepEqual(first, { ownerId: 'vscode-tab', applied: { cols: 140, rows: 40 } })

  // Narrow embedded webview attaches without focus: must not shrink the PTY.
  const second = arbiter.attach('sess-1', 'webview-pane', { cols: 60, rows: 18, kind: 'webview' })
  assert.deepEqual(second, { ownerId: 'vscode-tab', applied: null })

  // Competing resize from non-owner is recorded but ignored for PTY application.
  const blocked = arbiter.resize('sess-1', 'webview-pane', 55, 16)
  assert.deepEqual(blocked, { ownerId: 'vscode-tab', applied: null, ignored: true })

  // Explicit focus transfers ownership and returns the focused viewer's stored grid.
  const promoted = arbiter.focus('sess-1', 'webview-pane')
  assert.deepEqual(promoted, { ownerId: 'webview-pane', applied: { cols: 55, rows: 16 } })

  // Detaching the owner hands control back to the surviving viewer.
  const fallback = arbiter.detach('sess-1', 'webview-pane')
  assert.deepEqual(fallback, { ownerId: 'vscode-tab', applied: { cols: 140, rows: 40 } })
})

test('detachViewer cleans up across all sessions when a thin client disconnects', () => {
  const arbiter = new ViewportArbiter()
  arbiter.attach('s1', 'cli-a', { cols: 120, rows: 36 })
  arbiter.attach('s1', 'cli-b', { cols: 100, rows: 30 })
  arbiter.attach('s2', 'cli-a', { cols: 120, rows: 36 })

  const changes = arbiter.detachViewer('cli-a')
  assert.deepEqual(changes, [
    { sessionId: 's1', ownerId: 'cli-b', applied: { cols: 100, rows: 30 } },
    { sessionId: 's2', ownerId: null, applied: null }
  ])
  assert.deepEqual(arbiter.inspect('s2'), { ownerId: null, viewers: [] })
})
