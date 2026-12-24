'use strict'
const {randomUUID} = require('node:crypto')
const {realpathSync,statSync} = require('node:fs')
const {isAbsolute} = require('node:path')
const {timeOrigin} = require('node:perf_hooks').performance

// Receives argv after "ekko wrap". Only the launcher uses command, never IPC.
function parseWrap(argv) {
  if (!Array.isArray(argv) || !argv.every(s=>typeof s === 'string' && !s.includes('\0'))) {
    throw Error('invalid wrap arguments')
  }
  const [flag,name,separator,file,...args] = argv
  if (flag !== '--name' || !name || !/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,47}$/u.test(name) ||
      name.endsWith('.') || separator !== '--' || !file?.trim() || file.startsWith('-')) {
    throw Error('expected wrap --name <name> -- <command> [args...]')
  }
  const instance = randomUUID()
  // Identify this wrapper only. The daemon verifies the binding and grants control.
  function registrationFrame(project,generation,sessionId=null) {
    if (!isAbsolute(project) || !Number.isSafeInteger(generation) || generation < 0 ||
        (sessionId !== null && (typeof sessionId !== 'string' || !sessionId.trim()))) {
      throw Error('invalid wrap registration')
    }
    project = realpathSync(project)
    if (!statSync(project).isDirectory()) throw Error('invalid project')
    return {type:'wrap/register',project,name,instance,pid:process.pid,
      startedAt:Math.floor(timeOrigin),generation,sessionId}
  }
  return {command:{file,args,shell:false},registrationFrame}
}

module.exports = {parseWrap}
