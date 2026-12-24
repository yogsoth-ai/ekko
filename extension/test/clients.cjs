'use strict'
const {Session}=require('../session')
const {executable}=require('../launch')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http')
const {setTimeout:delay}=require('node:timers/promises')
const {once}=require('node:events')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {Room}=require('../room')
const {listen}=require('../bridge')
const {run}=require('../../skills/ekko-chat/scripts/ekko.cjs')
const clients=['codex','claude','gemini']

// Only local test endpoints and disposable CLI homes. No real model requests.
for(const cli of clients)test(cli+' accepts three peers and the human, interrupting the preceding request', {timeout:65000}, async t=>{
  async function until(condition,label) {
    const deadline=Date.now()+18000
    while(!condition() && !s.done && Date.now()<deadline)await delay(80)
    if (!condition()) assert.fail(label+' · '+s.driver.state+' · '+JSON.stringify(room.state().messages.map(m=>m.deliveries))+'\n'+text().slice(-850))
  }
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'ekko-tty-fixture-'+cli+'-'))
  const {file,prefix}=executable(cli)
  const cwd=path.join(home,'fixture')
  fs.mkdirSync(cwd)
  const env={}
  for(const k of ['SystemRoot','ComSpec','TEMP','TMP','PATH','PATHEXT','WINDIR','PROGRAMFILES','PROGRAMDATA','SystemDrive','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE'])if(process.env[k])env[k]=process.env[k]
  const args=[...prefix]
  const requests=new Set()
  const claudeTurns=new Map()
  const server=http.createServer((req,res)=>{
    const data=[]
    req.on('data',d=>data.push(d))
    req.on('end',()=>{
      const content=Buffer.concat(data).toString()
      const labels=content.match(/ekko-fixture-[a-z]+/g) || []
      if (labels.length) {
        if(cli==='claude'){
          const last=JSON.parse(content).messages?.findLast(m=>m.role==='user')
          const tags=JSON.stringify(last?.content??'').match(/ekko-fixture-[a-z]+/g) || []
          for(const label of tags)claudeTurns.set(label,tags)
        }
        for(const label of labels)requests.add(label)
        return
      }
      res.writeHead(400,{'Content-Type':'application/json'})
      res.end(JSON.stringify({error:{message:'local offline fixture',type:'invalid_request_error',code:400}}))
    })
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  Object.assign(env,{USERPROFILE:home,HOME:home,LOCALAPPDATA:path.join(home,'local'),APPDATA:path.join(home,'appdata'),CODEX_HOME:path.join(home,'.codex'),CLAUDE_CONFIG_DIR:path.join(home,'.claude'),TERM:'xterm-256color',COLORTERM:'truecolor',LANG:'en_US.UTF-8',NO_PROXY:'127.0.0.1,localhost',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_UPDATE_NOTIFIER:'1',DISABLE_AUTOUPDATER:'1',DISABLE_TELEMETRY:'1',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',OPENAI_API_KEY:'offline-local-fixture',OPENAI_BASE_URL:url+'/v1',ANTHROPIC_BASE_URL:url,ANTHROPIC_AUTH_TOKEN:'local-only',GEMINI_API_KEY:'local-only',GOOGLE_GEMINI_BASE_URL:url})
  for(const d of [env.LOCALAPPDATA,env.APPDATA,env.CODEX_HOME,env.CLAUDE_CONFIG_DIR,path.join(home,'.gemini')])fs.mkdirSync(d,{recursive:true})
  fs.writeFileSync(path.join(env.CODEX_HOME,'config.toml'),"check_for_update_on_startup = false\n[projects.'"+cwd+"']\ntrust_level = 'trusted'\n")
  fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR,'.claude.json'),JSON.stringify({hasCompletedOnboarding:true,theme:'dark',projects:{[cwd]:{hasTrustDialogAccepted:true}}}))
  fs.writeFileSync(path.join(home,'.gemini','trustedFolders.json'),JSON.stringify({[cwd]:'TRUST_FOLDER'}))
  fs.writeFileSync(path.join(home,'.gemini','settings.json'),JSON.stringify({security:{auth:{selectedType:'gemini-api-key'}},general:{enableAutoUpdate:false,enableAutoUpdateNotification:false},privacy:{usageStatisticsEnabled:false}}))
  if(cli==='codex')args.push('-c','model_provider="fixture"','-c','model_providers.fixture.name="fixture"','-c','model_providers.fixture.base_url="'+url+'/v1"','-c','model_providers.fixture.wire_api="responses"','-c','model_providers.fixture.env_key="OPENAI_API_KEY"')
  fs.mkdirSync(path.join(cwd,'channel'))
  fs.writeFileSync(path.join(cwd,'channel','ekko.db'),'')
  let s, lastScreen, exitReason
  const senders={}
  const room=new Room(cwd,(agent,identity,changed,remove)=>{
    if(agent.name==='Receiver') {
      s=new Session(cli,{file,args:[...args,...agent.args],initialTask:agent.args.at(-1),cwd,env:{...env,...identity,EKKO_PIPE:bridge.pipe}},changed)
      s.on('data',()=>{lastScreen=text()})
      s.once('exit',reason=>{exitReason=reason;remove()})
      return {driver:s.driver,dispose:()=>s.dispose()}
    }
    senders[agent.cli]={...identity,EKKO_PIPE:bridge.pipe}
    return {driver:{state:'idle'},dispose:remove}
  })
  const bridge=await listen(room)
  t.after(async()=>{
    bridge.close()
    room.dispose()
    server.closeAllConnections()
    server.close()
    await fs.promises.rm(home,{recursive:true,force:true,maxRetries:10,retryDelay:300})
  })
  room.dispatch('human',{type:'new',cli,name:'Receiver',prompt:'ekko-fixture-start\nverify seed 17'})
  for(const sender of clients)room.dispatch('human',{type:'new',cli:sender,name:sender})
  const text=()=>{
    if (s.done) return 'exited '+exitReason+' '+lastScreen
    const b=s.screen.buffer.active
    return Array.from({length:s.screen.rows},(_,i)=>b.getLine(b.baseY+i)?.translateToString(true)).join('\n').trimEnd()
  }
  if(cli==='claude') {
    // Simulate the human's first-run choices only in this disposable offline profile.
    for(const [title,option] of [['Trust this folder?',/❯\s*Yes, I trust this folder/],['WARNING: Claude Code running in Bypass Permissions mode',/❯\s*Yes, I accept/]]) {
      await until(()=>requests.has('ekko-fixture-start')||text().includes(title)||text().includes('Yes, I accept'),'startup')
      if(!text().includes(title))continue
      await delay(650)
      assert.ok(['blocked','input_guard'].includes(s.driver.state))
      if(/❯\s*No, exit/.test(text()))s.input('\x1b[B')
      await until(()=>option.test(text()),title)
      await delay(250)
      assert.match(text(),option)
      s.input('\r')
      await delay(1500)
      assert.notEqual(s.driver.state,'manual')
    }
  }
  await delay(1000)
  await until(()=>requests.has('ekko-fixture-start') && s.driver.state==='busy','initial prompt')
  const pid=s.pid
  if(cli==='gemini') {
    s.resize(55,20)
    await until(()=>text().includes('YOLO') && s.screen.cols===55 && /YOLO[^\n]*\n\s*\n▄/.test(text()) && s.driver.state==='busy','narrow YOLO')
  }
  for(const sender of [...clients,'human']){
    const tag='ekko-fixture-'+sender
    const body='@Receiver '+tag+'\nseed 17'
    const result=sender==='human'?room.dispatch('human',{type:'say',body}):await run(['say',body],senders[sender])
    assert.deepEqual(result.targets,['Receiver'])
    await until(()=>requests.has(tag),sender+' to '+cli)
    if(cli==='claude')assert.deepEqual(claudeTurns.get(tag),[tag],'Claude must receive the new task alone')
    await until(()=>s.driver.state==='busy','busy')
    assert.equal(s.pid,pid)
    assert.equal(room.state().messages.at(-1).deliveries[0].status,'working')
    t.diagnostic(sender+' → '+cli+' · pid '+pid)
    await delay(400)
  }
})
