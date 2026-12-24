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
