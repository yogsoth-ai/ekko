'use strict'
const {spawn} = require('node:child_process')
const {resolveCli} = require('./platform')

const clients = new Map([
  ['codex', ['@openai/codex/bin/codex.js', 'app-server', '--stdio']],
  ['claude', ['@anthropic-ai/claude-code/bin/claude.exe', '--help']],
  ['gemini', ['@google/gemini-cli/bundle/gemini.js', '--acp']]
])

function initialize(cli) {
  const clientInfo = {name:'ekko_probe',version:'1.0'}
  const params = cli === 'codex' ? {clientInfo} : {clientInfo,protocolVersion:1,clientCapabilities:{}}
  return JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params}) + '\n'
}

function capabilities(cli, message) {
  if (message.error) throw Error('initialize rejected')
  const result = message.result
  if (cli === 'codex' && typeof result?.userAgent === 'string') return {protocol:'app-server'}
  if (cli === 'gemini' && message.jsonrpc === '2.0' && result?.protocolVersion === 1) {
    const caps = result.agentCapabilities
    return {protocol:'acp',loadSession:caps?.loadSession === true,image:caps?.promptCapabilities?.image === true}
  }
  throw Error('incompatible reply')
}

// Probe a fresh process only. Never send a model prompt or auto-trust a workspace.
async function probe(cli, command, timeout = 30000) {
  if (!clients.has(cli)) throw Error('unsupported CLI')
  const [entry,...args] = clients.get(cli)
  command ??= resolveCli(cli,{[cli]:entry})
  if (!command) throw Error('CLI unavailable')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^EKKO_/i.test(key)))
  return new Promise((resolve,reject)=>{
    const child = spawn(command.file,[...command.prefix,...args],{windowsHide:true,env,stdio:['pipe','pipe','ignore']})
    let buffer = '', settled = false
    const timer = setTimeout(()=>finish(Error('probe timeout')),timeout)
    function finish(error, result) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.stdin.end()
      if (child.exitCode === null) child.kill()
      if (error) reject(error)
      else resolve(result)
    }
    child.on('error',()=>finish(Error('CLI unavailable')))
    child.stdin.on('error',()=>finish(Error('no reply')))
    child.stdout.on('error',()=>finish(Error('no reply')))
    child.on('close',code=>{
      if (cli !== 'claude' || code !== 0 || !buffer.trim()) return finish(Error('no reply'))
      finish(null,{protocol:'help',settings:/--settings\b/.test(buffer),sessionId:/--session-id\b/.test(buffer),
        resume:/--resume\b/.test(buffer),attach:/\battach\s+<id/.test(buffer)})
    })
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      if (settled) return
      buffer += chunk
      if (buffer.length > 1024 * 1024) return finish(Error('oversized reply'))
      if (cli === 'claude') return
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        let message
        try { message = JSON.parse(line) } catch { continue }
        if (message?.id !== 1 || message.method) continue
        try { finish(null,capabilities(cli,message)) } catch (error) { finish(error) }
        return
      }
    })
    if (cli === 'claude') child.stdin.end()
    else child.stdin.write(initialize(cli))
  })
}

// Caller supplies the current, exclusively owned binding and a fresh request id.
// The result is one wire frame. Only the owner may write it or advance receipts.
function promptFrame(binding, id, text) {
  const {protocol,sessionId,state} = binding
  if (state !== 'idle' || binding.owner !== 'ekko') throw Error('control unavailable')
  if (typeof sessionId !== 'string' || !sessionId.trim() || !Number.isSafeInteger(id) ||
      typeof text !== 'string' || !text.trim()) throw Error('invalid prompt')
  const content = [{type:'text',text}]
  switch (protocol) {
    case 'app-server':
      return {jsonrpc:'2.0',id,method:'turn/start',params:{threadId:sessionId,input:content}}
    case 'acp':
      return {jsonrpc:'2.0',id,method:'session/prompt',params:{sessionId,prompt:content}}
    case 'claude-stream':
      return {type:'user',session_id:sessionId,parent_tool_use_id:null,message:{role:'user',content}}
    default:
      throw Error('no prompt transport')
  }
}

module.exports = {probe,promptFrame}

if (require.main === module) {
  probe(process.argv[2]).then(result=>console.log(JSON.stringify(result)),error=>{
    console.error(error.message)
    process.exitCode = 1
  })
}
