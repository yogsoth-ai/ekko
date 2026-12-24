'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { History } = require('./history')

const attachmentPattern = /(?:"([^"\r\n]*?[\\/]channel[\\/]attachments[\\/][^"\r\n]+)"|'([^'\r\n]*?[\\/]channel[\\/]attachments[\\/][^'\r\n]+)'|((?:[A-Za-z]:[\\/]|\/|\.{0,2}[\\/])?[^\s"'<>|]*?channel[\\/]attachments[\\/][^\s"'<>|),;，。；、]+))/gi

function readAllMessages(historyOrRoot, { fromId = 1, toId = Number.MAX_SAFE_INTEGER, pageSize = 200 } = {}) {
  const owns = typeof historyOrRoot === 'string'
  const history = owns ? new History(historyOrRoot) : historyOrRoot
  try {
    const chunks = []
    let before = Number.MAX_SAFE_INTEGER
    const batch = Math.max(1, Math.min(1000, Number(pageSize) || 200))
    while (true) {
      const page = history.page('human', before, batch)
      if (!page.length) break
      chunks.push(page)
      const earliest = page[0].id
      if (earliest <= fromId || page.length < batch) break
      before = earliest
    }
    const all = []
    for (let i = chunks.length - 1; i >= 0; i--) {
      for (const msg of chunks[i]) {
        if (msg.id >= fromId && msg.id <= toId) all.push(msg)
      }
    }
    return all
  } finally {
    if (owns) history.close()
  }
}

function extractAttachments(body, projectRoot = '') {
  if (typeof body !== 'string' || !body) return []
  const seen = new Set()
  const results = []
  for (const match of body.matchAll(attachmentPattern)) {
    const raw = (match[1] || match[2] || match[3] || '').trim()
    if (!raw) continue
    const normalized = raw.replace(/\\/g, '/')
    const marker = normalized.toLowerCase().lastIndexOf('channel/attachments/')
    if (marker < 0) continue
    const tail = normalized.slice(marker + 'channel/attachments/'.length).replace(/[.,;:!?]+$/, '')
    if (!tail || tail.includes('/') || tail === '.' || tail === '..' || tail.includes('..')) continue
    if (seen.has(tail)) continue
    seen.add(tail)
    const relativePath = 'channel/attachments/' + tail
    let exists = false
    let bytes = null
    if (projectRoot) {
      const diskPath = path.join(projectRoot, 'channel', 'attachments', tail)
      try {
        const stat = fs.statSync(diskPath)
        if (stat.isFile()) {
          exists = true
          bytes = stat.size
        }
      } catch {}
    }
    results.push({ raw, filename: tail, relativePath, exists, bytes })
  }
  return results
}

module.exports = { readAllMessages, extractAttachments }
