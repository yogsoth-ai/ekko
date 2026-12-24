'use strict'

const INACTIVE_STATES = new Set(['closing', 'close_failed'])
const SEND_MODES = new Set(['ctrlEnter', 'enter'])

function normalizeSendMode(mode) {
  return SEND_MODES.has(mode) ? mode : 'ctrlEnter'
}

function selectableAgents(agents, op = '@', prefix = '') {
  const needle = String(prefix || '').toLowerCase()
  return (Array.isArray(agents) ? agents : []).filter(agent => {
    if (!agent || INACTIVE_STATES.has(agent.state)) return false
    if (op === '/release' && agent.state !== 'manual') return false
    return !needle || String(agent.name || '').toLowerCase().startsWith(needle)
  })
}

function resolveSendKey(event, mode = 'ctrlEnter') {
  if (!event || event.isComposing || event.keyCode === 229) return 'ignore'
  if (event.key !== 'Enter') return 'other'
  const active = normalizeSendMode(mode)
  if (active === 'ctrlEnter') {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) return 'send'
    if (!event.ctrlKey && !event.metaKey && !event.altKey) return 'newline'
    return 'ignore'
  }
  if (!event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) return 'send'
  if (event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) return 'newline'
  return 'ignore'
}

function shortcutFooter(mode = 'ctrlEnter') {
  return normalizeSendMode(mode) === 'ctrlEnter'
    ? '↑ ↓ 输入历史　·　Ctrl + Enter 发送　·　Enter 换行'
    : '↑ ↓ 输入历史　·　Enter 发送　·　Shift + Enter 换行'
}

function parseStampMs(stamp) {
  const m = String(stamp || '').match(/^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/)
  if (!m) return NaN
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
}

function shouldGroupMessage(prev, next, windowMs = 180000) {
  if (!prev || !next) return false
  if (prev.author !== next.author || (prev.icon || '') !== (next.icon || '')) return false
  const a = parseStampMs(prev.stamp)
  const b = parseStampMs(next.stamp)
  return Number.isFinite(a) && Number.isFinite(b) && b >= a && (b - a) <= windowMs
}

const api = {
  INACTIVE_STATES,
  normalizeSendMode,
  selectableAgents,
  resolveSendKey,
  shortcutFooter,
  parseStampMs,
  shouldGroupMessage,
}
if (typeof module !== 'undefined') module.exports = api
if (typeof window !== 'undefined') window.ekkoComposer = api
