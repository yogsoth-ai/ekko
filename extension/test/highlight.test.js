'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { parseFencedBlocks, renderHighlighted } = require('../media/highlight')

function fakeDocument() {
  const makeNode = (tag, text = '') => ({
    tag,
    className: '',
    children: [],
    _text: text,
    get textContent() {
      return this.children.length ? this.children.map(c => c.textContent).join('') : this._text
    },
    set textContent(v) {
      this._text = String(v)
      this.children = []
    },
    appendChild(child) {
      if (child.tag === '#fragment') this.children.push(...child.children)
      else this.children.push(child)
      return child
    },
  })
  return {
    createDocumentFragment: () => makeNode('#fragment'),
    createTextNode: text => makeNode('#text', text),
    createElement: tag => makeNode(tag),
  }
}

test('parseFencedBlocks preserves exact source text across closed, unclosed, and tilde fences', () => {
  const samples = [
    'hello world',
    'before\n```js\nconst x = 1\n```\nafter',
    'live typing\n```python\ndef f(x):\n  return x + 1',
    '~~~sh\necho "hi"\n~~~\nend',
    'inline ```not a fence``` stays prose',
    'outer\n````md\n```js\nconst a = 1\n```\n````\ndone',
  ]
  for (const sample of samples) {
    const segs = parseFencedBlocks(sample)
    assert.equal(segs.map(s => s.text).join(''), sample)
  }
  const unclosed = parseFencedBlocks('note\n```ts\nlet n = 2')
  assert.deepEqual(unclosed.map(s => s.type), ['text', 'fence-open', 'code'])
  assert.equal(unclosed[2].lang, 'ts')
})

test('renderHighlighted creates only safe span/text nodes and keeps literal XSS text lossless', () => {
  const doc = fakeDocument()
  const payload = 'intro\n```html\n<script>alert(1)</script>\n<img src=x onerror=evil()>\n```\ntail'
  const frag = renderHighlighted(payload, doc)
  assert.equal(frag.textContent, payload)
  const tags = []
  const walk = node => {
    tags.push(node.tag)
    for (const child of node.children) walk(child)
  }
  walk(frag)
  assert.ok(tags.every(t => t === '#fragment' || t === '#text' || t === 'span'))
})

test('tokenizeCode highlights keywords, strings, comments, numbers, and diff lines losslessly', () => {
  const { tokenizeCode } = require('../media/highlight')
  const cases = [
    ['js', 'const count = 42 // note\nreturn "ok"'],
    ['python', '# comment\ndef run(x):\n  return True if x > 3.14 else "no"'],
    ['go', 'func main() { /* block */ fmt.Println(0xff) }'],
    ['json', '{"enabled": true, "limit": 100}'],
    ['diff', '--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-old\n+new'],
  ]
  for (const [lang, code] of cases) {
    const tokens = tokenizeCode(code, lang)
    assert.equal(tokens.map(t => t.text).join(''), code)
    assert.ok(tokens.some(t => t.kind !== 'plain'), 'expected highlights for ' + lang)
  }
  const jsTokens = tokenizeCode('const n = 7 // c\n"s"', 'js')
  assert.ok(jsTokens.some(t => t.kind === 'keyword' && t.text === 'const'))
  assert.ok(jsTokens.some(t => t.kind === 'number' && t.text === '7'))
  assert.ok(jsTokens.some(t => t.kind === 'comment' && t.text === '// c'))
  assert.ok(jsTokens.some(t => t.kind === 'string' && t.text === '"s"'))
})

test('mixed newlines and fence lengths preserve exact block boundaries', () => {
  const source = '  ~~~~TS title\r\nconst x = 1\r~~~\n```\r\n~~~~~ \rnext\n'
  const segments = parseFencedBlocks(source)
  assert.deepEqual(segments.map(s => s.type), ['fence-open', 'code', 'fence-close', 'text'])
  assert.equal(segments[1].text, 'const x = 1\r~~~\n```\r\n')
  assert.equal(segments[1].lang, 'ts')
  assert.equal(renderHighlighted(source, fakeDocument()).textContent, source)
  assert.equal(parseFencedBlocks('```js`\n    ```')[0].type, 'text')
})

test('unfinished code and numeric exponents keep their lexical context', () => {
  const { tokenizeCode } = require('../media/highlight')
  const tokens = tokenizeCode('let x = 3e-4 // n\rreturn "a // b"\n/* const\n42', 'tsx')
  assert.deepEqual(tokens.filter(t => t.kind !== 'plain').map(t => [t.kind, t.text]), [
    ['keyword', 'let'], ['number', '3e-4'], ['comment', '// n'], ['keyword', 'return'],
    ['string', '"a // b"'], ['comment', '/* const\n42'],
  ])
  assert.equal(tokenizeCode('"# unfinished', 'py')[0].kind, 'string')
  assert.equal(tokenizeCode('const', 'constructor')[0].kind, 'keyword')
})

function classes(node, result = {}) {
  assert.ok(['#fragment', '#text', 'span'].includes(node.tag))
  if (node.className) (result[node.className] ||= []).push(node.textContent)
  for (const child of node.children) classes(child, result)
  return result
}

test('Markdown keeps markers and highlights nested inline and block syntax', () => {
  const source = '# Title **bold *also***\r\n> 1. [x] _done_ ~~old~~\n- ``a ` b``\nTitle\n===\n\n---\n    **literal**\n'
  const frag = renderHighlighted(source, fakeDocument())
  assert.equal(frag.textContent, source)
  assert.deepEqual(classes(frag), {
    'hl-heading': ['# Title **bold *also***', 'Title\n===\n'],
    'hl-bold': ['**bold *also***'], 'hl-italic': ['*also*', '_done_'],
    'hl-quote': ['> 1. [x] _done_ ~~old~~'], 'hl-list': ['1. [x] ', '- '],
    'hl-strike': ['~~old~~'], 'hl-raw': ['``a ` b``', '    **literal**'], 'hl-rule': ['---'],
  })
})

test('links, images and raw HTML remain inert, with no markup interpretation in code', () => {
  const links = ['[a](https://x/(y))', '![x](javascript:alert(1))', '[b][id]', '<a@b.test>', '<https://example.com>']
  const source = links.join(' ') + '\n[id]: /path\n<img src=x onerror=evil()>\n`**raw**`\n~~~js\n"**raw**"\n~~~'
  const frag = renderHighlighted(source, fakeDocument())
  assert.equal(frag.textContent, source)
  const found = classes(frag)
  assert.deepEqual(found['hl-link'], [...links, '[id]: /path'])
  assert.deepEqual(found['hl-string'], ['"**raw**"'])
  assert.equal(found['hl-bold'], undefined)
})

test('prose callbacks see mentions inside emphasis but skip inline and fenced code', () => {
  const source = '## **@Ada** `@inline` [@link](url)\n~~~\n@code\n~~~\n@Bob'
  const doc = fakeDocument()
  const seen = []
  const frag = renderHighlighted(source, doc, { renderText(parent, text) {
    seen.push(...text.match(/@\w+/g) || [])
    parent.appendChild(doc.createTextNode(text))
  } })
  assert.deepEqual(seen, ['@Ada', '@Bob'])
  assert.equal(frag.textContent, source)
})

test('escapes, identifiers, unfinished drafts and long punctuation stay literal', () => {
  for (const source of ['a_b_c \\*word\\* **open', '`'.repeat(12000) + 'x`', '*'.repeat(24000), 'a\u0000中\u0301\r\n\t\n']) {
    const frag = renderHighlighted(source, fakeDocument())
    assert.equal(frag.textContent, source)
    assert.equal(classes(frag)['hl-italic'], undefined)
  }
})

test('GFM tables skip escaped and inline code pipes', () => {
  const source = 'A | B\n:--- | ---:\n**x** | `a|b` \\| y\n\nx | y'
  const frag = renderHighlighted(source, fakeDocument())
  assert.equal(frag.textContent, source)
  const found = classes(frag)
  assert.deepEqual(found['hl-table'], ['|', '|', '|'])
  assert.deepEqual(found['hl-raw'], ['`a|b`'])
  assert.deepEqual(found['hl-bold'], ['**x**'])
})

test('quoted fences stop at a matching close or the end of the quote', () => {
  const source = '> ~~~js\n> const s = "**literal**"\n> ~~~\n> ```python\n> def f():\n**tail**'
  const frag = renderHighlighted(source, fakeDocument())
  assert.equal(frag.textContent, source)
  const found = classes(frag)
  assert.deepEqual(found['hl-keyword'], ['const', 'def'])
  assert.deepEqual(found['hl-bold'], ['**tail**'])
})

test('every prefix of mixed Markdown drafts round-trips, including surrogate pairs', () => {
  const doc = fakeDocument()
  const source = '> 2. [ ] **_A_** \\` ``hi`` <x@y.z>\r\n~~~go\nfunc f() {} // 漢字\n~~~\r[𠮷](<x>)\n'
  for (let i = 0; i <= source.length; i++) {
    const draft = source.slice(0, i)
    assert.equal(renderHighlighted(draft, doc).textContent, draft)
  }
})
