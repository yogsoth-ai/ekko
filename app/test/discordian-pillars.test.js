'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { quickItems } = require('../media/quick-switcher')
const { replyId, attachmentNames, shouldFold, applyThemeTokens } = require('../media/message-polish')

test('quick switch ranks exact, prefix and subsequence matches without reordering the roster', () => {
  const agents = ['Ivory Rose', 'Iron', 'Ir'].map((name, id) => ({ name, id }))
  const items = quickItems('@iR', agents, new Map())
  assert.deepEqual(items.map(item => item.action), [2, 1, 0].map(id => ({ type: 'term', id })))
  assert.equal(agents[0].name, 'Ivory Rose')
  assert.deepEqual(quickItems('missing', agents, new Map()), [])
})

test('numbered jumps prefer the exact row and commands are fixed actions', () => {
  const rows = new Map([123, 12].map(id => [id, { message: { id, author: 'A', body: 'Blue lake' } }]))
  const search = q => quickItems(q, [], rows).map(item => item.action)
  assert.deepEqual(search('#12')[0], { type: 'jump', id: 12 })
  assert.equal(search('lake').length, 2)
  assert.deepEqual(search('/export'), [{ type: 'export' }])
  assert.deepEqual(search('/close --all'), [{ type: 'closeAll' }])
  assert.deepEqual(search('/close --all now'), [])
})

test('recognizes structured replies and leading quote headers only', () => {
  assert.equal(replyId({ replyTo: 42, body: '> #7' }), 42)
  for (const body of ['> ↩ 回复 #42\ntext', '> #42 Iris: task', '回复 #42：结论']) {
    assert.equal(replyId({ body }), 42)
  }
  for (const body of ['discuss #42', '#42', '> #0', '> #42x', '> #9007199254740992', 'code\n> #42']) {
    assert.equal(replyId({ body }), null)
  }
})

test('extracts only flat local PNG basenames from quoted clipboard paths, prose and attachments', () => {
  const body = '看 "D:\\my project\\channel\\attachments\\图 1.png" /tmp/channel/attachments/a.PNG channel/attachments/a.PNG'
  assert.deepEqual(attachmentNames({ body, attachments: [{ path: 'channel/attachments/b.png' }] }), ['图 1.png', 'a.PNG', 'b.png'])
  for (const path of ['../channel/attachments/a.png', 'D:\\..\\channel\\attachments\\a.png',
    'https://bad/channel/attachments/x.png', '//server/channel/attachments/a.png',
    ...['../a.png', '..\\a.png', '%2e%2e%2fa.png', 'a/b.png', 'a.svg', 'a.png?x', 'a.png.exe',
      'a.png#x', 'a.png:alt.png', 'CON.png'].map(tail => 'channel/attachments/' + tail)]) {
    assert.deepEqual(attachmentNames({ body: path, attachments: [{ path }] }), [], path)
  }
})

test('long output folds unless human, important, failed or carrying evidence', () => {
  const message = { author: 'Agent', body: 'a\nb\nc\nd\ne\nf' }
  const fold = changes => shouldFold({ ...message, ...changes }, 'Owner')
  assert.equal(fold({}), true)
  assert.equal(fold({ body: 'decision' }), false)
  assert.equal(fold({ body: 'output'.repeat(300) }), true)
  for (const changes of [{ author: 'Owner' }, { sender: 'human' }, { kind: 'question' }, { kind: 'all' },
    { deliveries: [{ status: 'working' }, { status: 'failed' }] }, { attachments: [{ path: 'x.txt' }] },
    { body: message.body + '\nchannel/attachments/file.pdf' }]) assert.equal(fold(changes), false)
})

test('theme replacement allows only own token keys and valid hex widths, clearing stale colors', () => {
  const colors = new Map([['--keep', '#fff']])
  const root = { style: { setProperty: (key, value) => colors.set(key, value), removeProperty: key => colors.delete(key) } }
  const vars = { '--ekko-hl-heading': '#abc', '--ekko-hl-string': '#ABCd', '--ekko-hl-link': '#010203', '--ekko-hl-bold': '#abcdefAA' }
  applyThemeTokens(root, { ...vars, '--keep': '#000', '--ekko-hl-evil': '#fff', color: '#fff' })
  assert.deepEqual(Object.fromEntries(colors), { '--keep': '#fff', ...vars })
  for (const value of ['#12345', '#1234567', '#abc;', 'url(x)', ['#abc'], null]) {
    applyThemeTokens(root, Object.assign(Object.create(vars), { '--ekko-hl-bold': value }))
    assert.deepEqual([...colors], [['--keep', '#fff']])
  }
  applyThemeTokens(root, vars)
  applyThemeTokens(root, null)
  assert.equal(colors.size, 1)
})
