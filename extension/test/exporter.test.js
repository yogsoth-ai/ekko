'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { History } = require('../history')
const { readAllMessages, extractAttachments } = require('../exporter')

const owner = { id: 'human', name: 'Pthahnix', icon: '' }
const vega = { id: 'v1', name: 'Vega', icon: 'code' }
const reed = { id: 'r1', name: 'Reed', icon: 'terminal' }

function makeProject(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-export-'))
  fs.mkdirSync(path.join(root, 'channel', 'attachments'), { recursive: true })
  fs.writeFileSync(path.join(root, 'channel', 'ekko.db'), '')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

test('readAllMessages paginates beyond 60 messages in ascending ID order and includes DMs for owner', t => {
  const root = makeProject(t)
  const history = new History(root)
  try {
    for (let i = 1; i <= 75; i++) {
      const sender = i % 3 === 0 ? vega : owner
      const targets = i % 3 === 0 ? [reed] : [vega]
      history.append(sender, 'message #' + i, targets)
    }
  } finally {
    history.close()
  }

  const full = readAllMessages(root, { pageSize: 20 })
  assert.equal(full.length, 75)
  assert.equal(full[0].id, 1)
  assert.equal(full[74].id, 75)

  const slice = readAllMessages(root, { fromId: 10, toId: 25, pageSize: 7 })
  assert.equal(slice.length, 16)
  assert.equal(slice[0].id, 10)
  assert.equal(slice[15].id, 25)
})

test('extractAttachments finds Windows, POSIX, and relative attachment paths safely and deduplicates', t => {
  const root = makeProject(t)
  const pngPath = path.join(root, 'channel', 'attachments', 'shot-1.png')
  fs.writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]))

  const body = [
    '"d:\\YOGSOTH-AI\\channel\\attachments\\shot-1.png" 看得到吗',
    '重复引用 channel/attachments/shot-1.png',
    '缺失文件 "/srv/proj/channel/attachments/missing-2.png"，以及非法穿越 channel/attachments/../ekko.db',
  ].join('\n')

  const list = extractAttachments(body, root)
  assert.deepEqual(list.map(a => ({
    filename: a.filename,
    relativePath: a.relativePath,
    exists: a.exists,
    bytes: a.bytes,
  })), [
    { filename: 'shot-1.png', relativePath: 'channel/attachments/shot-1.png', exists: true, bytes: 8 },
    { filename: 'missing-2.png', relativePath: 'channel/attachments/missing-2.png', exists: false, bytes: null },
  ])
})

test('renderChannelMarkdown includes message IDs, receipt ledger, attachments, and folds consecutive noise', t => {
  const { renderChannelMarkdown } = require('../exporter')
  const root = makeProject(t)
  fs.writeFileSync(path.join(root, 'channel', 'attachments', 'ui-shot.png'), Buffer.from('1234567890'))

  const sample = [
    {
      id: 1, stamp: '2026/12/23 20:54:00', author: 'Pthahnix', icon: '',
      body: '看看截图 "d:\\proj\\channel\\attachments\\ui-shot.png"',
      deliveries: [
        { name: 'Vega', status: 'working', reason: '' },
        { name: 'Reed', status: 'failed', reason: '手动接管' },
      ],
    },
    {
      id: 2, stamp: '2026/12/23 20:54:10', author: 'Vega', icon: 'code', kind: 'progress', visibility: 'public',
      body: 'step 1 complete',
      deliveries: [],
    },
    {
      id: 3, stamp: '2026/12/23 20:54:15', author: 'Reed', icon: 'terminal',
      body: '收到',
      deliveries: [{ name: 'Pthahnix', status: 'delivered', reason: '' }],
    },
    {
      id: 4, stamp: '2026/12/23 20:54:20', author: 'Vega', icon: 'code', kind: 'progress',
      body: 'failed progress with delivery failure must never fold',
      deliveries: [{ name: 'Reed', status: 'failed', reason: '会话尚未就绪' }],
    },
    {
      id: 5, stamp: '2026/12/23 20:55:00', author: 'Vega', icon: 'code',
      body: '@Pthahnix 已复现根因并给出修复方案。',
      deliveries: [{ name: 'Pthahnix', status: 'delivered', reason: '' }],
    },
  ]

  const { markdown, stats } = renderChannelMarkdown(sample, {
    projectName: 'ekko',
    projectRoot: root,
    linkPrefix: '../..',
    exportedAt: '2026/12/24 17:15:00',
  })

  assert.deepEqual(stats, {
    messages: 5,
    receipts: 5,
    failures: 2,
    attachments: 1,
    foldedGroups: 1,
    foldedMessages: 2,
  })
  assert.match(markdown, /# ekko 频道全量导出/)
  assert.match(markdown, /### #1 · 2026\/12\/23 20:54:00 · Pthahnix/)
  assert.match(markdown, /Reed: 未投递 \[failed\] \(手动接管\)/)
  assert.match(markdown, /<details><summary>折叠过程\/回执噪音：#2–#3（共 2 条/)
  // #4 had a failed delivery so it must stay OUTSIDE <details>
  const afterDetails = markdown.split('</details>')[1]
  assert.match(afterDetails, /### #4 · 2026\/12\/23 20:54:20 · Vega/)
  assert.match(afterDetails, /### #5 · 2026\/12\/23 20:55:00 · Vega/)
  // Attachment index links to relative path and message #1
  assert.match(markdown, /\| ui-shot\.png \| #1 \| \[channel\/attachments\/ui-shot\.png\]\(\.\.\/\.\.\/channel\/attachments\/ui-shot\.png\) \| 存在 \(10 B\) \|/)

  // foldNoise: false produces zero <details> blocks while keeping every message
  const rawDump = renderChannelMarkdown(sample, { projectName: 'ekko', projectRoot: root, foldNoise: false })
  assert.equal(rawDump.stats.foldedGroups, 0)
  assert.equal(rawDump.markdown.includes('<details>'), false)
  assert.match(rawDump.markdown, /### #2 ·/)
  assert.match(rawDump.markdown, /### #3 ·/)
})

test('exportChannelToFile writes Markdown atomically with computed relative attachment links', t => {
  const { exportChannelToFile } = require('../exporter')
  const root = makeProject(t)
  const img = path.join(root, 'channel', 'attachments', 'proof.png')
  fs.writeFileSync(img, Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9]))

  const history = new History(root)
  try {
    const id1 = history.append(owner, '审查 "' + img + '"', [vega])
    history.update(id1, vega.id, 'working')
    history.append(vega, 'done progress 1', [], { visibility: 'public', kind: 'progress' })
    history.append(reed, 'done progress 2', [], { visibility: 'public', kind: 'progress' })
  } finally {
    history.close()
  }

  const outFile = path.join(root, 'reports', 'exports', 'channel.md')
  const res = exportChannelToFile(root, outFile, { exportedAt: '2026/12/24 17:20:00' })
  assert.equal(res.outPath, outFile)
  assert.equal(res.stats.messages, 3)
  assert.equal(res.stats.attachments, 1)
  assert.equal(res.stats.foldedGroups, 1)
  const disk = fs.readFileSync(outFile, 'utf8')
  assert.equal(disk, res.markdown)
  assert.match(disk, /\[proof\.png\]\(\.\.\/\.\.\/channel\/attachments\/proof\.png\) \(6 B\)/)
  assert.match(disk, /<details><summary>折叠过程\/回执噪音：#2–#3/)
})
