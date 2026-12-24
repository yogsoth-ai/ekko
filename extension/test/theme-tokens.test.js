'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { readThemeTokens } = require('../theme-tokens')

async function fixture(t, files) {
  const root = await fs.mkdtemp(path.join(__dirname, 'theme-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(path.join(root, 'themes'))
  for (const [name, data] of Object.entries(files)) {
    await fs.writeFile(path.join(root, name), typeof data === 'string' ? data : JSON.stringify(data))
  }
  const themes = [{ id: 'Night', label: 'Local name', path: './themes/child.json' }]
  const extension = { extensionPath: root, packageJSON: { contributes: { themes } } }
  return active => readThemeTokens({
    workspace: { getConfiguration: section => ({ get: key => section === 'workbench' && key === 'colorTheme' && active }) },
    extensions: { all: [{ packageJSON: {} }, extension] },
  })
}

const rule = (scope, foreground) => ({ scope, settings: { foreground } })

test('matches a theme id or label and resolves JSONC includes relative to each file', async t => {
  const read = await fixture(t, {
    'themes/child.json': '\uFEFF' + String.raw`{
      // strings retain /* comments */ and trailing commas
      "name": "https://example.test/\",]/*x*/",
      "include": "../base.json",
      "tokenColors": [
        { "scope": "keyword", "settings": {"foreground": "#1234",}, },
        { "scope": "markup.bold", "settings": {"fontStyle": "bold"} },
      ], /* end */
    }`,
    'base.json': { include: './themes/common.json', tokenColors: [
      rule(['markup.heading.markdown', 'markup.bold, markup.italic'], '#abc'),
      rule('text.html.markdown markup.inline.raw.string.markdown', '#111'),
      rule('markup.quote', '#222'), rule('markup.list.unnumbered.markdown', '#333'),
      rule('markup.underline.link.markdown', '#444'), rule('keyword', '#555'),
    ] },
    'themes/common.json': { tokenColors: [
      rule('keyword, string', '#ABCDEF'), rule('comment.line', '#abababab'),
      rule('constant.numeric', '#777'), rule('source.js string', '#fff'),
    ] },
  })
  const result = await read('Night')
  assert.deepEqual(result, {
    '--ekko-hl-heading': '#abc', '--ekko-hl-bold': '#abc', '--ekko-hl-italic': '#abc',
    '--ekko-hl-raw': '#111', '--ekko-hl-quote': '#222', '--ekko-hl-list': '#333',
    '--ekko-hl-link': '#444', '--ekko-hl-keyword': '#1234', '--ekko-hl-string': '#ABCDEF',
    '--ekko-hl-comment': '#abababab', '--ekko-hl-number': '#777',
  })
  assert.deepEqual(await read('Local name'), result)
  assert.deepEqual(await read('Other'), {})
})

test('cycles terminate and invalid colors cannot override a valid parent', async t => {
  const read = await fixture(t, {
    'themes/child.json': { include: '../base.json', tokenColors: [
      rule('comment', '#fff; background:url(x)'), rule('number', '#12345'), null, rule('markup.list', '#000'),
    ] },
    'base.json': { include: 'themes/child.json', tokenColors: [rule('comment', '#ccc')] },
  })
  assert.deepEqual(await read('Night'), { '--ekko-hl-list': '#000', '--ekko-hl-comment': '#ccc' })
})

test('unavailable themes fall back cleanly and broken includes retain child rules', async t => {
  const read = await fixture(t, {
    'themes/child.json': { include: '../bad.json', tokenColors: [rule('keyword', '#456')] },
    'bad.json': '{',
  })
  assert.deepEqual(await read('Night'), { '--ekko-hl-keyword': '#456' })
  const missing = await fixture(t, {})
  assert.deepEqual(await missing('Night'), {})
})
