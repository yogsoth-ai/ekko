'use strict'
const {spawn:spawnChild} = require('node:child_process')
const {isAbsolute} = require('node:path')
const {promptFrame} = require('../transport-probe')
const {createLease} = require('./lease')
const clients = new Map([
  ['gemini',require('./gemini-adapter')],
  ['claude',require('./claude-adapter')],
  ['codex',require('./codex-adapter')]
])

// One child and one generation per binding. The daemon owns durable message IDs.
function createAdapter(cli, options) {
  const {command,cwd,env,lease,generation,onReceipt,spawn=spawnChild,timeout=60000} = options
  const client = clients.get(cli)
  if (!client || typeof onReceipt !== 'function' || !isAbsolute(cwd) || !Array.isArray(command.prefix)) throw Error('invalid launch')
  lease.check(generation)
  let state = 'starting', sessionId, active, timer, serial = 0, buffer = ''
  const seen = new Set()
  const current = ()=>lease.owner === 'ekko' && lease.generation === generation
  const nextId = ()=>++serial
  function receipt(status) {
    if (active && current()) onReceipt({generation,sessionId,...active,status})
  }
  function finish(status) {
    clearTimeout(timer)
    const previous = active
    active = undefined
    state = 'idle'
    if (current()) onReceipt({generation,sessionId,...previous,status})
  }
  function stop() {
    if (state === 'closed') return
    clearTimeout(timer)
    state = 'closed'
    receipt('unknown')
    active = undefined
  }
  function arm() {
    timer = setTimeout(stop,timeout)
    timer.unref()
  }
  function write(frame) {
    const data = JSON.stringify(frame)+'\n'
    if (!current() || state === 'closed' || state === 'blocked') return
    try { child.stdin.write(data) } catch { stop() }
  }
  function ready(id) {
    if (typeof id !== 'string' || !id.trim()) return stop()
    clearTimeout(timer)
    sessionId = id
    state = 'idle'
  }
  const wire = client({options,nextId,write,ready,receipt,finish,stop,
    get active() { return active },get sessionId() { return sessionId }})
  lease.claim(generation)
  const child = spawn(command.file,[...command.prefix,...wire.args],{cwd,env,shell:false,windowsHide:true})
  child.on('error',stop).on('close',stop)
  child.stdin.on('error',stop)
  child.stderr.on('error',stop)
  if (wire.stderr) child.stderr.setEncoding('utf8').on('data',wire.stderr)
  else child.stderr.resume()
  child.stdout.on('error',stop).on('end',stop).setEncoding('utf8').on('data',chunk=>{
    if (!current() || state === 'closed' || state === 'blocked') return
    const lines = (buffer+chunk).split('\n')
    buffer = lines.pop()
    if (buffer.length > 1024*1024) return stop()
    for (const line of lines) {
      if (!current() || state === 'closed' || state === 'blocked') return
      if (line.length > 1024*1024) return stop()
      if (!line.trim()) continue
      let frame
      try { frame = JSON.parse(line) } catch { return stop() }
      if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return stop()
      if (frame.method && frame.id != null) {
        state = 'blocked'
        return
      }
      wire.receive(frame)
    }
  })
  arm()
  wire.start()
  return {
    get hooksDisabled() { return wire.hooksDisabled },
    get state() { return current() ? state : 'revoked' },
    get sessionId() { return sessionId },
    prompt(expected,messageId,text) {
      lease.check(expected)
      lease.check(generation)
      if (!Number.isSafeInteger(messageId) || seen.has(messageId)) throw Error('invalid or duplicate message')
      const requestId = nextId()
      const frame = promptFrame({protocol:wire.protocol,sessionId,state,owner:lease.owner},requestId,text)
      active = {requestId,messageId}
      seen.add(messageId)
      state = 'busy'
      arm()
      write(frame)
    },
    interrupt(expected) {
      lease.check(expected)
      lease.check(generation)
      if (!wire.interrupt || state !== 'busy') throw Error('interrupt unavailable')
      wire.interrupt()
    },
    close() {
      stop()
      child.kill()
    }
  }
}

const {parseWrap} = require('./wrap-cli.cjs')
module.exports = {createLease,createAdapter,parseWrap}
