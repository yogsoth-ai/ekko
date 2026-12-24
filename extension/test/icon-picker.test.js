'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { icons } = require('../launch')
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
