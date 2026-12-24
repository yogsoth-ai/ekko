'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { selectableAgents } = require('../media/composer-helpers')

test('selectableAgents immediately excludes closing and close_failed sessions from all pickers', () => {
  const roster = [
    { id: '1', name: 'Reed', state: 'idle' },
    { id: '2', name: 'Vega', state: 'closing' },
    { id: '3', name: 'Mira', state: 'close_failed' },
    { id: '4', name: 'Lynx', state: 'manual' },
    { id: '5', name: 'Sage', state: 'busy' },
  ]
  assert.deepEqual(selectableAgents(roster, '/close').map(a => a.name), ['Reed', 'Lynx', 'Sage'])
  assert.deepEqual(selectableAgents(roster, '@').map(a => a.name), ['Reed', 'Lynx', 'Sage'])
  assert.deepEqual(selectableAgents(roster, '/edit', 'v').map(a => a.name), [])
  assert.deepEqual(selectableAgents(roster, '/release').map(a => a.name), ['Lynx'])
})

test('resolveSendKey supports configurable ctrlEnter and enter modes while protecting IME composition', () => {
  const { resolveSendKey, shortcutFooter } = require('../media/composer-helpers')
  assert.equal(resolveSendKey({ key: 'Enter' }, 'ctrlEnter'), 'newline')
  assert.equal(resolveSendKey({ key: 'Enter', ctrlKey: true }, 'ctrlEnter'), 'send')
  assert.equal(resolveSendKey({ key: 'Enter', ctrlKey: true, isComposing: true }, 'ctrlEnter'), 'ignore')
  assert.equal(resolveSendKey({ key: 'Enter', keyCode: 229 }, 'ctrlEnter'), 'ignore')

  assert.equal(resolveSendKey({ key: 'Enter' }, 'enter'), 'send')
  assert.equal(resolveSendKey({ key: 'Enter', shiftKey: true }, 'enter'), 'newline')
  assert.equal(resolveSendKey({ key: 'Enter', isComposing: true }, 'enter'), 'ignore')

  assert.match(shortcutFooter('ctrlEnter'), /Ctrl \+ Enter 发送.*Enter 换行/)
  assert.match(shortcutFooter('enter'), /Enter 发送.*Shift \+ Enter 换行/)
})

test('shouldGroupMessage groups consecutive messages by the same author within 3 minutes', () => {
  const { shouldGroupMessage } = require('../media/composer-helpers')
  const a = { author: 'Tess', icon: 'code', stamp: '2026/12/24 16:10:00' }
  const b = { author: 'Tess', icon: 'code', stamp: '2026/12/24 16:12:30' }
  const late = { author: 'Tess', icon: 'code', stamp: '2026/12/24 16:14:00' }
  const renamedIcon = { author: 'Tess', icon: 'rocket', stamp: '2026/12/24 16:11:00' }
  const other = { author: 'Mira', icon: 'code', stamp: '2026/12/24 16:11:00' }
  assert.equal(shouldGroupMessage(a, b), true)
  assert.equal(shouldGroupMessage(a, late), false)
  assert.equal(shouldGroupMessage(a, renamedIcon), false)
  assert.equal(shouldGroupMessage(a, other), false)
})
