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
