'use strict'
const {randomUUID} = require('node:crypto')

module.exports = function claude(io) {
  const {command,hooks,resume,sessionId = resume ? undefined : randomUUID()} = io.options
  if (typeof sessionId !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(sessionId)) {
    throw Error('invalid Claude session')
  }
  if (command.prefix.some(arg=>/^(?:--(?:settings|session-id|resume|continue|input-format|output-format|fork-session)|-[rc])(?:=|$)/.test(arg))) {
    throw Error('conflicting Claude arguments')
  }
  const args = ['-p','--verbose','--input-format','stream-json','--output-format','stream-json',
    resume ? '--resume' : '--session-id',sessionId]
  // Only launch supplies trusted hook definitions. Inline settings expire with the process.
  if (hooks) args.push('--settings',JSON.stringify({hooks}))
  const seen = new Set()
  let working = false
  function receive(frame) {
    if (!io.active || frame.session_id !== sessionId) return
    if (frame.uuid) {
      if (seen.has(frame.uuid)) return
      seen.add(frame.uuid)
    }
    if (frame.type === 'assistant' && !working) {
      working = true
      io.receipt('working')
    }
    if (frame.type === 'result') {
      working = false
      io.finish(frame.subtype === 'success' && !frame.is_error ? 'completed' : 'failed')
    }
  }
  return {protocol:'claude-stream',args,start:()=>io.ready(sessionId),receive}
}
