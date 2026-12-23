'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {once}=require('node:events')
const {setTimeout:delay}=require('node:timers/promises')
const {Session}=require('../session')
const {Room}=require('../room')
const {listen}=require('../bridge')
const {run}=require('../../skills/ekko-chat/scripts/ekko.cjs')
const {initialize}=require('../../skills/ekko-init/scripts/init.cjs')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')

test('ten independent ConPTY participants handle broadcast, handback and parent exit', {timeout:40000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ekko-ten-'))
  initialize(root)
  const fixture=[
    'process.stdin.setRawMode(true)',
    'const prompt=()=>process.stdout.write("\\x1b[2J\\x1b[H› Ask Codex to do anything\\r")',
    'prompt()',
    'process.stdin.on("data",buf=>{',
    '  const text=buf.toString()',
    '  if(text.includes("/exit"))return process.exit(0)',
    '  if(text.includes("[Ekko · ")) {',
    '    require("node:fs").appendFileSync(process.env.TARGET,text)',
    '    process.stdout.write("\\x1b[2J\\x1b[H• Working (1s • esc to interrupt)\\n› Ask Codex to do anything\\r")',
    '  } else prompt()',
    '})'
  ].join('\n')
  const all=[]
  const room=new Room(root,(agent,identity,changed,remove)=>{
    const target=path.join(root,agent.name)
    const env={...process.env,...identity,EKKO_PIPE:bridge.pipe,TARGET:target}
    const session=new Session(agent.cli,{file:process.execPath,args:['-e',fixture],cwd:root,env},changed)
    session.once('exit',remove)
    all.push({session,env,target})
    return {driver:session.driver,session,close:()=>session.close(),dispose:()=>session.dispose()}
  })
  const bridge=await listen(room)
  t.after(async()=>{
    bridge.close()
    room.dispose()
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200})
  })
  async function until(fn) {
    for(let i=0;i<300 && !fn();i++)await delay(50)
    assert.ok(fn(),String(fn))
  }
  room.dispatch('human',{type:'new',cli:'codex',name:'Lead'})
  const lead=(...args)=>run(args,all[0].env)
  await Promise.all(Array.from({length:9},(_,i)=>lead('new','codex','--name','Unit'+i)))
  await until(()=>all.length===10 && all.every(a=>a.session.driver.state==='idle'))
  assert.equal(new Set(all.map(a=>a.session.pid)).size,10)
  all[1].session.input('manual')
  const result=await lead('say','hold benchmark')
  assert.equal(result.targets.length,9)
  await until(()=>room.state().messages[0].deliveries.filter(d=>d.status==='working').length===8)
  assert.equal(fs.existsSync(all[1].target),false)
  const id=room.members()[1].id
  room.dispatch('human',{type:'release',id})
  await lead('say','@'+room.members()[1].name+' verify seed 17')
  await until(()=>fs.existsSync(all[1].target))
  assert.ok(!fs.readFileSync(all[1].target,'utf8').includes('hold benchmark'))
  const gone=once(all[0].session,'exit')
  await lead('close','self')
  await gone
  assert.equal(room.members().length,9)
  assert.ok(all.slice(1).every(a=>a.session.driver.state==='busy'))
  assert.ok(all.slice(2).every(a=>fs.readFileSync(a.target,'utf8').includes('hold benchmark')))
})
