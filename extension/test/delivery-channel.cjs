'use strict'

const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { Room } = require('../room')
const { Driver } = require('../driver')

function channel(t) {
  const root = mkdtempSync(join(tmpdir(), 'ekko-delivery-'))
  t.after(() => {
    room.dispose()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  mkdirSync(join(root, 'channel'))
  writeFileSync(join(root, 'channel', 'ekko.db'), '')
  const room = new Room(root, (agent, env, changed, exit) => {
    const writes = []
    const driver = new Driver(agent.cli, (data, done) => {
      writes.push(data)
      done?.()
    }, changed)
    driver.screen('idle')
    return { driver, writes, exit, close: () => driver.end(), dispose: () => driver.end() }
  })
  function spawn(name) {
    const { id } = room.dispatch('human', { type: 'new', cli: 'codex', name })
    return { id, ...room.member(id).peer }
  }
  const say = body => room.dispatch('human', { type: 'say', body })
  return { room, spawn, say }
}

module.exports = { channel }
