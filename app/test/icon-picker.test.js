'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const icons = Object.keys(require('@vscode/codicons/dist/metadata.json'))
  .filter(name => name !== 'blank' && /^[a-z0-9-]+$/.test(name))
const { PINNED_ICONS, filterIcons } = require('../media/icon-picker')

test('all curated terminal icons exist in bundled Codicons metadata', () => {
  const bundled = new Set(icons)
  const missing = PINNED_ICONS.filter(name => !bundled.has(name))
  assert.deepEqual(missing, [])
})

test('filterIcons prioritizes pinned terminal icons and ranks prefix matches before substring matches', () => {
  const curated = filterIcons(icons, '', false)
  assert.equal(curated.length, PINNED_ICONS.length)
  assert.equal(curated[0], 'terminal')

  const expanded = filterIcons(icons, '', true)
  assert.equal(expanded.length, icons.length)
  assert.deepEqual(expanded.slice(0, PINNED_ICONS.length), PINNED_ICONS)

  const matches = filterIcons(icons, 'term', false)
  assert.ok(matches.length >= 6)
  assert.ok(matches[0].startsWith('term'))
  const firstNonPrefix = matches.findIndex(name => !name.startsWith('term'))
  if (firstNonPrefix >= 0) {
    assert.ok(matches.slice(0, firstNonPrefix).every(name => name.startsWith('term')))
  }
})

test('renderIconGrid creates selectable visual Codicon tiles and expands full set on demand', () => {
  const { renderIconGrid } = require('../media/icon-picker')
  const makeNode = tag => ({
    tag,
    type: '',
    className: '',
    title: '',
    textContent: '',
    dataset: {},
    attrs: {},
    children: [],
    setAttribute(k, v) { this.attrs[k] = v },
    appendChild(child) {
      if (child.tag === '#fragment') this.children.push(...child.children)
      else this.children.push(child)
      return child
    },
    replaceChildren(...nodes) {
      this.children = []
      for (const n of nodes) this.appendChild(n)
    },
  })
  const doc = { createDocumentFragment: () => makeNode('#fragment'), createElement: makeNode }
  const container = makeNode('div')
  const picked = []
  let toggled = null
  renderIconGrid(container, icons, { selected: 'code', query: '', showAll: false, onToggleAll: v => { toggled = v } }, n => picked.push(n), doc)
  const tiles = container.children.filter(c => c.className.includes('icon-tile'))
  assert.equal(tiles.length, PINNED_ICONS.length)
  const codeTile = tiles.find(t => t.dataset.icon === 'code')
  assert.equal(codeTile.attrs['aria-pressed'], 'true')
  assert.equal(codeTile.children[0].className, 'codicon codicon-code')
  tiles[0].onclick()
  assert.deepEqual(picked, ['terminal'])
  const moreBtn = container.children.find(c => c.className === 'icon-more')
  assert.ok(moreBtn)
  moreBtn.onclick()
  assert.equal(toggled, true)
})
