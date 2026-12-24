'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { History } = require('./history')

const attachmentPattern = /(?:"([^"\r\n]*?[\\/]channel[\\/]attachments[\\/][^"\r\n]+)"|'([^'\r\n]*?[\\/]channel[\\/]attachments[\\/][^'\r\n]+)'|((?:[A-Za-z]:[\\/]|\/|\.{0,2}[\\/])?[^\s"'<>|]*?channel[\\/]attachments[\\/][^\s"'<>|),;，。；、]+))/gi

const receiptLabels = {
  delivered: '已送达',
  working: '已开始',
  submitted: '已写入终端',
  unconfirmed: '待核对',
  skipped: '已跳过',
  queued: '排队中',
  pending: '投递中',
  interrupting: '打断中',
  failed: '未投递',
  manual: '手动接管',
}

const ackOnlyPattern = /^(?:@[\p{L}\p{N}_.-]+\s+)*(?:收到|已收到|好的|明白|了解|ok|okay|ack|roger|got it|hello world)[。.!！\s]*$/iu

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

function escapeCell(text) {
  return String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function formatBeijingTime(date = new Date()) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  const pad = n => String(n).padStart(2, '0')
  return [
    shifted.getUTCFullYear(),
    pad(shifted.getUTCMonth() + 1),
    pad(shifted.getUTCDate()),
  ].join('/') + ' ' + [
    pad(shifted.getUTCHours()),
    pad(shifted.getUTCMinutes()),
    pad(shifted.getUTCSeconds()),
  ].join(':')
}

function isNoiseMessage(msg, { user = 'Pthahnix' } = {}) {
  if (!msg) return false
  if (msg.author === user) return false
  if ((msg.deliveries || []).some(d => d.status === 'failed' || d.status === 'unconfirmed')) return false
  if (extractAttachments(msg.body).length > 0) return false
  if (msg.kind === 'question' || msg.kind === 'all') return false
  if (msg.kind === 'note' || msg.kind === 'notice' || msg.kind === 'progress') return true
  if (msg.refMessage !== undefined && msg.refMessage !== null) return true
  const trimmed = String(msg.body || '').trim()
  return trimmed.length <= 40 && ackOnlyPattern.test(trimmed)
}

function partitionForFolding(messages, { foldNoise = true, minFoldRun = 2, user = 'Pthahnix' } = {}) {
  if (!foldNoise) return messages.map(msg => ({ folded: false, messages: [msg] }))
  const groups = []
  let buffer = []
  const flush = () => {
    if (!buffer.length) return
    if (buffer.length >= minFoldRun) groups.push({ folded: true, messages: buffer })
    else for (const msg of buffer) groups.push({ folded: false, messages: [msg] })
    buffer = []
  }
  for (const msg of messages) {
    if (isNoiseMessage(msg, { user })) buffer.push(msg)
    else {
      flush()
      groups.push({ folded: false, messages: [msg] })
    }
  }
  flush()
  return groups
}

function formatDelivery(d) {
  const label = receiptLabels[d.status] || d.status
  const detail = d.reason ? ` (${d.reason})` : ''
  return `${d.name}: ${label} [${d.status}]${detail}`
}

function renderMessageBlock(msg, attachments, linkPrefix = '') {
  const tags = []
  if (msg.visibility) tags.push(msg.visibility)
  if (msg.topic) tags.push(`topic:${msg.topic}`)
  if (msg.kind) tags.push(`kind:${msg.kind}`)
  if (msg.refMessage !== undefined && msg.refMessage !== null) tags.push(`ref:#${msg.refMessage}`)
  const tagText = tags.length ? ' · ' + tags.map(t => '`' + t + '`').join(' ') : ''
  const lines = [
    `### #${msg.id} · ${msg.stamp} · ${msg.author}${tagText}`,
    '',
    String(msg.body || '').replace(/\r\n/g, '\n').trimEnd(),
    '',
  ]
  const deliveries = msg.deliveries || []
  const receiptText = deliveries.length
    ? deliveries.map(formatDelivery).join('; ')
    : '无收件人（仅记录）'
  lines.push(`- **回执**：${receiptText}`)
  if (attachments.length) {
    const refs = attachments.map(a => {
      const href = linkPrefix ? path.posix.join(linkPrefix.replace(/\\/g, '/'), a.relativePath) : a.relativePath
      const status = a.exists ? `${a.bytes} B` : '未找到本地文件'
      return `[${a.filename}](${href}) (${status})`
    }).join(', ')
    lines.push(`- **附件**：${refs}`)
  }
  lines.push('')
  return lines.join('\n')
}

function renderChannelMarkdown(messages, options = {}) {
  const projectName = options.projectName || 'Ekko'
  const projectRoot = options.projectRoot || ''
  const linkPrefix = options.linkPrefix || ''
  const user = options.user || 'Pthahnix'
  const exportedAt = options.exportedAt || formatBeijingTime()
  const foldNoise = options.foldNoise !== false
  const minFoldRun = options.minFoldRun ?? 2

  const statusCounts = new Map()
  const failures = []
  const attachmentIndex = new Map()
  const msgAttachments = new Map()
  let receiptCount = 0

  for (const msg of messages) {
    for (const d of msg.deliveries || []) {
      receiptCount++
      statusCounts.set(d.status, (statusCounts.get(d.status) || 0) + 1)
      if (d.status === 'failed') {
        failures.push({ id: msg.id, stamp: msg.stamp, author: msg.author, name: d.name, reason: d.reason || '' })
      }
    }
    const found = extractAttachments(msg.body, projectRoot)
    msgAttachments.set(msg.id, found)
    for (const item of found) {
      let entry = attachmentIndex.get(item.filename)
      if (!entry) {
        entry = { ...item, messageIds: [] }
        attachmentIndex.set(item.filename, entry)
      }
      entry.messageIds.push(msg.id)
    }
  }

  const groups = partitionForFolding(messages, { foldNoise, minFoldRun, user })
  const foldedGroups = groups.filter(g => g.folded).length
  const foldedMessages = groups.filter(g => g.folded).reduce((sum, g) => sum + g.messages.length, 0)

  const lines = [
    `# ${projectName} 频道全量导出`,
    '',
    '| 指标 | 数值 |',
    '| --- | --- |',
    `| 导出时间 | ${exportedAt} |`,
    `| 消息总数 | ${messages.length} |`,
    `| 回执总数 | ${receiptCount} |`,
    `| 未投递回执 | ${failures.length} |`,
    `| 附件引用数 | ${attachmentIndex.size} |`,
    `| 防噪音折叠组 | ${foldedGroups} 组（共 ${foldedMessages} 条） |`,
    '',
    '## 回执汇总',
    '',
  ]

  if (statusCounts.size) {
    lines.push('| 状态 | 标签 | 数量 |', '| --- | --- | --- |')
    for (const [status, count] of statusCounts) {
      lines.push(`| ${escapeCell(status)} | ${escapeCell(receiptLabels[status] || status)} | ${count} |`)
    }
    lines.push('')
  } else {
    lines.push('暂无投递回执。', '')
  }

  if (failures.length) {
    lines.push('### 未投递明细', '', '| 消息号 | 时间 | 发送者 | 目标 | 原因 |', '| --- | --- | --- | --- | --- |')
    for (const f of failures) {
      lines.push(`| #${f.id} | ${escapeCell(f.stamp)} | ${escapeCell(f.author)} | ${escapeCell(f.name)} | ${escapeCell(f.reason)} |`)
    }
    lines.push('')
  }

  lines.push('## 完整对话记录', '')
  if (!messages.length) {
    lines.push('频道暂无消息。', '')
  } else {
    for (const group of groups) {
      if (group.folded) {
        const firstId = group.messages[0].id
        const lastId = group.messages[group.messages.length - 1].id
        const authors = [...new Set(group.messages.map(m => m.author))].join(', ')
        lines.push(`<details><summary>折叠过程/回执噪音：#${firstId}–#${lastId}（共 ${group.messages.length} 条，发送者：${authors}）</summary>`, '')
        for (const msg of group.messages) {
          lines.push(renderMessageBlock(msg, msgAttachments.get(msg.id) || [], linkPrefix))
        }
        lines.push('</details>', '')
      } else {
        const msg = group.messages[0]
        lines.push(renderMessageBlock(msg, msgAttachments.get(msg.id) || [], linkPrefix))
      }
    }
  }

  lines.push('## 附件索引', '')
  if (!attachmentIndex.size) {
    lines.push('本导出未包含附件引用。', '')
  } else {
    lines.push('| 文件名 | 引用消息号 | 相对路径 | 状态 |', '| --- | --- | --- | --- |')
    for (const entry of attachmentIndex.values()) {
      const href = linkPrefix ? path.posix.join(linkPrefix.replace(/\\/g, '/'), entry.relativePath) : entry.relativePath
      const status = entry.exists ? `存在 (${entry.bytes} B)` : '未找到本地文件'
      const ids = entry.messageIds.map(id => '#' + id).join(', ')
      lines.push(`| ${escapeCell(entry.filename)} | ${ids} | [${escapeCell(entry.relativePath)}](${href}) | ${status} |`)
    }
    lines.push('')
  }

  return {
    markdown: lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n',
    stats: {
      messages: messages.length,
      receipts: receiptCount,
      failures: failures.length,
      attachments: attachmentIndex.size,
      foldedGroups,
      foldedMessages,
    },
  }
}

module.exports = {
  readAllMessages,
  extractAttachments,
  isNoiseMessage,
  partitionForFolding,
  renderChannelMarkdown,
}

function exportChannelToFile(source, outPath, options = {}) {
  const isString = typeof source === 'string'
  const projectRoot = options.projectRoot || (isString ? source : source?.root || '')
  const historyOrRoot = isString ? source : source?.history || projectRoot
  if (!historyOrRoot) throw Error('project root or history is required')
  const projectName = options.projectName || (projectRoot ? path.basename(projectRoot) : 'Ekko')
  const messages = readAllMessages(historyOrRoot, {
    fromId: options.fromId ?? 1,
    toId: options.toId ?? Number.MAX_SAFE_INTEGER,
    pageSize: options.pageSize ?? 200,
  })
  let linkPrefix = options.linkPrefix
  if (linkPrefix === undefined && outPath && projectRoot) {
    const rel = path.relative(path.dirname(path.resolve(outPath)), path.resolve(projectRoot))
    linkPrefix = rel ? rel.replace(/\\/g, '/') : ''
  }
  const { markdown, stats } = renderChannelMarkdown(messages, {
    ...options,
    projectName,
    projectRoot,
    linkPrefix: linkPrefix || '',
  })
  const bytes = Buffer.byteLength(markdown, 'utf8')
  if (!outPath) return { outPath: '', markdown, stats, bytes }
  const resolved = path.resolve(outPath)
  const dir = path.dirname(resolved)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = resolved + '.' + process.pid + '.' + Date.now() + '.tmp'
  try {
    fs.writeFileSync(tmp, markdown, 'utf8')
    fs.renameSync(tmp, resolved)
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    throw error
  }
  return { outPath: resolved, markdown, stats, bytes }
}

module.exports.exportChannelToFile = exportChannelToFile
