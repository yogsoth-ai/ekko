'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {probe} = require('../transport-probe')

function fixture(source) {
  return {file:process.execPath, prefix:['-e',source,'--']}
}

test('Codex probe ignores notifications and waits for the matching init reply', async () => {
  const result = await probe('codex',fixture(`
    process.stdin.once('data', data => {
      const m = JSON.parse(data)
      if (m.method !== 'initialize' || !m.params.clientInfo.name) process.exit(1)
      console.log(JSON.stringify({method:'thread/started'}))
      console.log(JSON.stringify({id:88,error:{code:-1}}))
      console.log(JSON.stringify({id:m.id,result:{userAgent:'codex',codexHome:'private'}}))
    })
    process.stdin.resume()
  `))
  assert.deepEqual(result,{protocol:'app-server'})
})

test('ACP requires v1 and reports only negotiated capabilities', async () => {
  const child = fixture(`
    process.stdin.once('data', data => {
      const {id,params} = JSON.parse(data)
      if (params.protocolVersion !== 1 || process.argv.includes('--skip-trust')) process.exit(1)
      console.log(JSON.stringify({jsonrpc:'2.0',id,result:{protocolVersion:1,
        agentCapabilities:{loadSession:true,promptCapabilities:{image:true}}}}))
    })
  `)
  assert.deepEqual(await probe('gemini',child),{protocol:'acp',loadSession:true,image:true})
  await assert.rejects(probe('gemini',fixture('console.log(JSON.stringify({id:1,jsonrpc:"2.0",result:{protocolVersion:2}}))')),/incompatible/)
})

test('Claude help only advertises options and never starts a prompt', async () => {
  const child = fixture(`
    if (process.argv.at(-1) !== '--help') process.exit(1)
    console.log('--settings <file> --session-id <uuid> --resume [id] attach <id>')
  `)
  assert.deepEqual(await probe('claude',child),{protocol:'help',settings:true,sessionId:true,resume:true,attach:true})
})

test('unknown CLI, missing binary, errors, EOF and stalls fail closed', async () => {
  await assert.rejects(probe('cc',fixture('')),/unsupported/)
  await assert.rejects(probe('claude',{file:'ekko-absent-binary',prefix:[]}),/unavailable/)
  await assert.rejects(probe('codex',fixture('console.log(JSON.stringify({id:1,error:{message:"private"}}))')),/rejected$/)
  await assert.rejects(probe('gemini',fixture('console.log("startup")')),/reply/)
  await assert.rejects(probe('codex',fixture('setInterval(()=>{},5000)'),150),/timeout/)
})
