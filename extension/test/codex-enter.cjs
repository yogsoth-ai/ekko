'use strict'

// Windows only. Each sample gets a fresh ConPTY, Codex profile and loopback provider.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const {once} = require('node:events')
const {execFileSync} = require('node:child_process')
const {setTimeout: delay} = require('node:timers/promises')
const {Session} = require('../session')
const {executable} = require('../launch')

const {file, prefix} = executable('codex')
const payloads = {
  short: '[Ekko · USER Pthahnix] probe-start '+ '文'.repeat(12)+'x'.repeat(17)+' probe-end',
  ivy: '[Ekko · PEER tess-discord-architect] probe-start '+'x'.repeat(92)+'\n' +
    '文'.repeat(30)+'\n'+'文'.repeat(32)+'x'.repeat(22)+'\n'+'x'.repeat(196)+' probe-end\n',
  long: '[Ekko · USER Pthahnix] probe-start\n' + '检查换行和回车。'.repeat(180) + '\nprobe-end',
}
const modes = ['inline', 'split0', 'split100']

function profile(root, url) {
  const env = {}
  for (const key of ['SystemRoot','ComSpec','PATH','PATHEXT','WINDIR','PROGRAMFILES','PROGRAMDATA',
    'SystemDrive','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  Object.assign(env, {
    USERPROFILE:root, HOME:root, TEMP:path.join(root,'tmp'), TMP:path.join(root,'tmp'), CODEX_HOME:path.join(root,'profile'),
    APPDATA:path.join(root,'roaming'), LOCALAPPDATA:path.join(root,'local'),
    TERM:'xterm-256color', COLORTERM:'truecolor', LANG:'en_US.UTF-8',
    HTTP_PROXY:'http://127.0.0.1:1', HTTPS_PROXY:'http://127.0.0.1:1', NO_PROXY:'127.0.0.1',
    OPENAI_API_KEY:'local-fixture-only', OPENAI_BASE_URL:url, NO_UPDATE_NOTIFIER:'1',
  })
  for (const dir of [env.CODEX_HOME,env.APPDATA,env.LOCALAPPDATA,env.TEMP]) fs.mkdirSync(dir)
  fs.writeFileSync(path.join(env.CODEX_HOME,'config.toml'), [
    'check_for_update_on_startup = false',
    'model_provider = "fixture"',
    '[analytics]', 'enabled = false',
    '[model_providers.fixture]', 'name = "fixture"', 'base_url = "'+url+'"',
    'wire_api = "responses"', 'env_key = "OPENAI_API_KEY"',
    "[projects.'"+root+"']", "trust_level = 'trusted'",
  ].join('\n'))
  return env
}

function screen(s) {
  const b = s.screen.buffer.active
  const rows = Array.from({length:s.screen.rows},(_,i)=>b.getLine(b.baseY+i)?.translateToString(true) || '')
  return {rows, x:b.cursorX, y:b.cursorY}
}

async function sample(size, mode, interrupt=false) {
  const body = payloads[size]
  const requests = []
  let initial = false
  const server = http.createServer(async (req,res)=>{
    const chunks = []
    for await (const c of req) chunks.push(c)
    if (req.method==='POST' && req.url==='/v1/responses') {
      const input = JSON.parse(Buffer.concat(chunks).toString()).input
      const last = input.findLast(m=>m.role==='user')
      const value = last?.content?.find(c=>c.type==='input_text')?.text || ''
      if (value==='initial-probe') initial=true
      else requests.push({exact:value===body, length:value.length, trimmed:value===body.trimEnd(),
        prefix:value.startsWith('[Ekko · '), hasTag:value.includes('probe-start')})
      return // Hold this local turn open so the prompt cannot reset or retry.
    }
    res.writeHead(404).end()
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'ekko-cr-'))
  let s
  try {
    const env = profile(root,'http://127.0.0.1:'+server.address().port+'/v1')
    if (!sample.version) {
      sample.version = execFileSync(file,[...prefix,'--version'],{cwd:root,env,encoding:'utf8',windowsHide:true}).trim()
      console.log(JSON.stringify({version:sample.version,os:os.release(),node:process.version}))
    }
    const args = [...prefix,'--dangerously-bypass-approvals-and-sandbox','-c','model_reasoning_effort="high"']
    s = new Session('codex',{file,args,cwd:root,env},()=>{})
    let reason
    s.once('exit',msg=>{reason=msg})
    const deadline = Date.now()+15000
    while (!s.done && s.driver.state!=='idle' && Date.now()<deadline) await delay(25)
    if (s.done) throw Error('Codex exited '+reason)
    await delay(300)
    if (s.driver.state!=='idle' || requests.length) throw Error('No clean prompt '+screen(s).rows.join('\n').trim())
    if (interrupt) {
      s.write('\x1b[200~initial-probe\x1b[201~\r')
      while ((!initial || s.driver.state!=='busy') && Date.now()<deadline) await delay(10)
      if (!initial || s.driver.state!=='busy') throw Error('Initial turn missing')
      await delay(300)
      requests.length = 0
      s.write('\x1b')
      while (s.driver.state!=='idle' && Date.now()<deadline) await delay(5)
      if (s.driver.state!=='idle') throw Error('No prompt after Esc '+screen(s).rows.join('\n').trim())
    }
    const packet = '\x1b[200~'+body+'\x1b[201~'
    const start = performance.now()
    let gap = 0
    if (mode==='inline') s.write(packet+'\r')
    else if (mode==='inside') s.write('\x1b[200~'+body+'\r\x1b[201~')
    else {
      s.write(packet)
      if (mode==='split100') await delay(100)
      gap = Math.round(performance.now()-start)
      s.write('\r')
    }
    await delay(2000)
    if (s.done) throw Error('Codex exited '+reason)
    const {rows,x,y} = screen(s)
    const prompt = rows.findLastIndex(line=>/^\s*›/.test(line))
    const tail = rows.findLastIndex(line=>line.includes('probe-end'))
    console.log(JSON.stringify({size,mode,interrupt,gap,length:body.length,requests,state:s.driver.state,x,y,prompt,tail,
      blankAfterEnd:tail>=0 && y===tail+1 && !rows[y].trim(),
      draft:requests.length ? undefined : rows.slice(Math.max(0,y-2),y+2).map(line=>line.slice(-65))}))
  } finally {
    s?.dispose()
    server.closeAllConnections()
    server.close()
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200})
  }
}

async function main() {
  if (process.platform!=='win32') throw Error('Windows ConPTY required')
  const selected = process.argv[2]
  if (selected && !Object.hasOwn(payloads,selected)) throw Error('Expected short, ivy or long')
  if (!selected || selected==='short') await sample('short','inside') // CR inside paste, no submit key
  for (const size of selected ? [selected] : Object.keys(payloads)) {
    for (const interrupt of [false,true]) {
      for (const mode of modes) await sample(size,mode,interrupt)
    }
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
