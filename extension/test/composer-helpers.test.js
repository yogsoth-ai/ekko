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
