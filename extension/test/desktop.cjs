'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { setTimeout: delay } = require('node:timers/promises')
const { version } = require('../package.json')

test('an isolated desktop host opens the installed channel, shares a process and honors manual takeover', {timeout:90000}, async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-desktop-'))
  const root = path.join(tmp, 'demo')
  const dir = path.join(tmp, 'extensions')
  const profile = path.join(tmp, 'profile')
  const bin = path.join(tmp, 'cli')
  const script = path.join(bin,'node_modules/@openai/codex/bin/codex.js')
  const settings = path.join(profile, 'User')
  const fixture = path.join(tmp, 'test-driver')
  for (const folder of [root, settings, fixture, path.dirname(script)]) fs.mkdirSync(folder,{recursive:true})
  fs.writeFileSync(path.join(settings,'settings.json'),JSON.stringify({
    'telemetry.telemetryLevel':'off','update.mode':'none','extensions.autoUpdate':false,
    'extensions.autoCheckUpdates':false,'workbench.startupEditor':'none','security.workspace.trust.enabled':false,
    'workbench.tips.enabled':false,'chat.disableAIFeatures':true
  }))
  fs.writeFileSync(script, [
    'const fs=require("node:fs")',
    'process.stdin.setRawMode(true)',
    'fs.writeFileSync("started",String(process.pid))',
    'console.log("SAME-PTY",process.pid)',
    'console.log("› Ask Codex to do anything")',
    'process.stdin.on("data",data=>{',
    '  fs.appendFileSync("input",data)',
    '  console.log("typed",String(data))',
    '  if(String(data).includes("/exit"))process.exit(0)',
    '})'
  ].join('\n'))
  fs.writeFileSync(path.join(fixture,'package.json'),JSON.stringify({
    name:'ekko-integration-driver',publisher:'local',version:'1.0.0',engines:{vscode:'^1.115.0'},main:'index.js'
  }))
  fs.writeFileSync(path.join(fixture,'index.js'),'exports.activate=()=>{}')
  fs.writeFileSync(path.join(fixture,'run.js'), [
    'const api=require("vscode"), fs=require("node:fs"), path=require("node:path")',
    'const root=api.workspace.workspaceFolders[0].uri.fsPath',
    'exports.run=async()=>{',
    ' const ext=api.extensions.getExtension("yogsoth-ai.ekko")',
    ' try{',
    '   await ext.activate()',
    '   await api.commands.executeCommand("ekko.open")',
    '   const report=()=>fs.writeFileSync(path.join(root,"status"),JSON.stringify({active:ext.isActive,terminals:api.window.terminals.map(t=>t.name),tabs:api.window.tabGroups.all.flatMap(g=>g.tabs.map(t=>t.label))}))',
    '   report()',
    '   const timer=setInterval(report,200)',
    '   for(let i=0;i<250 && !fs.existsSync(path.join(root,"finish"));i++)await new Promise(r=>setTimeout(r,200))',
    '   clearInterval(timer)',
    ' }catch(e){fs.writeFileSync(path.join(root,"failure"),String(e.stack));throw e}',
    '}'
  ].join('\n'))
  const env = {...process.env, EKKO_USER_DATA_DIR:profile, EKKO_EXTENSIONS_DIR:dir}
  delete env.VSCODE_IPC_HOOK_CLI
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VSCODE_DEV
  const cli = process.env.PATH.split(path.delimiter).map(dir=>path.join(dir,'code.cmd')).find(file=>fs.existsSync(file))
  const exe = process.env.EKKO_TEST_EDITOR || path.resolve(cli,'../../Code.exe')
  const release = path.resolve(__dirname,'../../dist/v'+version)
  execFileSync(process.execPath,[require.resolve('../../skills/ekko-init/scripts/init.cjs'),'--root',root,'--from',release], {env,windowsHide:true,timeout:30000})
  const pathKey = Object.keys(env).find(k=>k.toLowerCase()==='path')
  env[pathKey]=[bin,path.dirname(process.execPath),path.join(env.SystemRoot,'System32'),env.SystemRoot].join(path.delimiter)
  const editor=spawn(exe,[
    '--user-data-dir',profile,'--extensions-dir',dir,'--extensionDevelopmentPath='+fixture,
    '--extensionTestsPath='+path.join(fixture,'run.js'),'--remote-debugging-port=0',
    '--disable-updates','--disable-telemetry','--disable-gpu','--skip-welcome','--skip-release-notes','--new-window',root
  ],{env,windowsHide:true,stdio:['ignore','pipe','pipe']})
  let stderr='',socket
  editor.stderr.on('data',b=>{stderr=(stderr+String(b)).slice(-2500)})
  editor.stdout.on('data',b=>{stderr=(stderr+String(b)).slice(-2500)})
  const read = file=>{try{return fs.readFileSync(path.join(root,file),'utf8')}catch{return ''}}
  t.after(async()=>{
    socket?.close()
    fs.writeFileSync(path.join(root,'finish'),'')
    if(editor.exitCode==null)await Promise.race([once(editor,'exit'),delay(4500,undefined,{ref:false})])
    if(editor.exitCode==null)editor.kill()
    await fs.promises.rm(tmp,{recursive:true,force:true,maxRetries:8,retryDelay:300})
  })
  async function until(fn,label,attempts=100){
    for(let i=0;i<attempts;i++){
      if(read('failure'))throw Error(read('failure'))
      const result=await fn()
      if(result)return result
      if(editor.exitCode!=null)break
      await delay(150)
    }
    const logs=path.join(profile,'logs')
    for(const f of fs.readdirSync(logs,{recursive:true}).filter(f=>/(exthost|renderer|main)\.log$/.test(f))) {
      t.diagnostic(f+' '+fs.readFileSync(path.join(logs,f),'utf8').split('\n').filter(l=>/ekko|error|test|exception/i.test(l)).slice(-8).join('\n').slice(-1300))
    }
    throw Error(label+' '+read('status')+' '+stderr)
  }
  // The Windows installer mutex can delay Code startup by 30 seconds.
  await until(()=>read('status'),'extension did not open',350)
  assert.equal(JSON.parse(read('status')).active,true)
  await until(()=>read('status').includes('Ekko'),'channel tab')
  const port = await until(()=>{
    try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]}catch{return stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]}
  },'debug port')
  const targets = async()=>await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()
  const pages=await targets()
  t.diagnostic(JSON.stringify(pages.map(p=>[p.type,p.url.split('?')[0].slice(-72)])))
  const target=pages.find(p=>p.type==='iframe'&&p.url.includes('webview')) || pages.find(p=>p.type==='page'&&p.url.includes('workbench'))
  socket=new WebSocket(target.webSocketDebuggerUrl)
  await once(socket,'open')
  let serial=0
  const contexts = new Set()
  socket.addEventListener('message',e=>{
    const {method,params}=JSON.parse(e.data)
    if(method==='Runtime.executionContextCreated' && params.context.auxData?.isDefault)contexts.add(params.context.id)
    if(method==='Runtime.executionContextDestroyed')contexts.delete(params.executionContextId)
  })
  function call(method,params={}){
    const id=++serial
    return new Promise((resolve,reject)=>{
      function receive(event){
        const r=JSON.parse(event.data)
        if(r.id!==id)return
        socket.removeEventListener('message',receive)
        if(r.error)reject(Error(r.error.message))
        else resolve(r.result)
      }
      socket.addEventListener('message',receive)
      socket.send(JSON.stringify({method,params,id}))
    })
  }
  await call('Runtime.enable')
  async function evaluate(expression,contextId){
    const result=await call('Runtime.evaluate',{contextId,expression,returnByValue:true,awaitPromise:true})
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||'evaluate failed')
    return result.result.value
  }
  const context = await until(async()=>{
    for(const id of contexts)if(await evaluate('!!window.ekkoAgents && document.getElementById("project").textContent==="demo"',id).catch(()=>false))return id
  },'channel webview not ready')
  const run=expression=>evaluate(expression,context)
  await run('document.getElementById("launch").click();document.getElementById("nick").value="Vega";document.getElementById("save").click()')
  await until(()=>read('started'),'CLI did not start')
  const pid=read('started')
  await until(()=>read('status').includes('Vega'),'terminal tab not found')
  await run('document.querySelector("#roster [aria-label*=内嵌终端]").click()')
  await until(()=>run('document.getElementById("terminal").textContent.includes("SAME-PTY")'),'xterm did not paint the CLI')
  assert.equal(await run('document.getElementById("log").textContent.includes("SAME-PTY")'),false)
  await run('document.querySelector("#terminal textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",code:"Tab",keyCode:9,bubbles:true,cancelable:true}))')
  await until(()=>read('input').includes('\t'),'Tab did not reach the process')
  await until(()=>run('window.ekkoAgents()[0]?.state==="input_guard"'),'input protection')
  await run('document.getElementById("hideNative").click();window.ekkoPost({type:"say",body:"@Vega refuse-this"})')
  await until(()=>run('document.querySelector("#log").textContent.includes("输入保护")'),'receipt')
  assert.equal(read('input').includes('refuse-this'),false)
  await run('window.ekkoPost({type:"edit",id:window.ekkoAgents()[0].id,icon:"beaker",name:"Atlas"})')
  await until(()=>read('status').includes('Atlas'),'icon replacement')
  assert.equal(read('started'),pid)
  await run('window.ekkoPost({type:"close",id:window.ekkoAgents()[0].id})')
  await until(()=>run('window.ekkoAgents()[0]?.state==="close_failed"'),'guarded exit timeout')
  assert.equal(read('input').includes('/exit'),false)
  await run('document.querySelector("#roster [aria-label^=强制结束]").click()')
  assert.equal(await run('document.getElementById("confirm").open'),true)
  await run('document.getElementById("proceed").click()')
  await until(()=>run('window.ekkoAgents().length===0'),'confirmed forced exit')
  await until(()=>{try { process.kill(Number(pid),0); return false } catch (e) {return e.code==='ESRCH'}},'CLI exit')
  assert.equal(read('input').includes('refuse-this'),false)
})
