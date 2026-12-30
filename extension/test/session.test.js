'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {once} = require('node:events')
const {Session} = require('../session')
const wait = ms => new Promise(done=>setTimeout(done,ms))
async function until(check) {
  const end=Date.now()+7000
  while (!check() && Date.now()<end) await wait(25)
  assert.ok(check(),'timeout waiting for '+check)
}

test('xterm keyboard and version responses do not take over an unattended CLI',()=>{
  const keys=[]
  const {TerminalReplies}=require('../terminal-replies')
  const session={replies:new TerminalReplies(data=>keys.push(data))}
  const reply='\x1bP>|xterm.js(6.1.0-beta.337)\x1b\\'
  for(const data of [reply,'\x1b[?0u','\x1b[?31u','\x1b[?0u'+reply]){
    Session.prototype.input.call(session,data)
  }
  assert.deepEqual(keys,[])
  const typed=['\x1b[97;5u',reply+'x','\x1b[200~'+reply+'\x1b[201~','a']
  for(const data of typed)Session.prototype.input.call(session,data)
  assert.deepEqual(keys,[typed[0],'x',typed[2],typed[3]])
})

test('two displays can drive one real TTY, human typing wins, and exit removes the session', {skip:process.platform!=='win32',timeout:18000},async t=>{
  const script = [
    'process.stdin.setRawMode(true)',
    'console.log("echo-tty", process.stdout.isTTY, process.pid)',
    'process.stdout.write("› Ask Codex to do anything\\r")',
    'process.stdin.on("data", b=>{',
    '  if (b.toString().includes("/exit")) process.exit(0)',
    '  console.log("observed:",JSON.stringify(b.toString()))',
    '  if(b.toString().includes("ok-to-deliver")) {',
    '    process.stdout.write("• Working (1s • esc to interrupt)\\n› Ask Codex to do anything\\r")',
    '    setTimeout(()=>process.stdout.write("\\x1b[2J\\x1b[H› Ask Codex to do anything\\r"),150)',
    '  } else process.stdout.write("› Ask Codex to do anything\\r")',
    '})'
  ].join('\n')
  const p=new Session('codex', {file:process.execPath,args:['-e',script],cwd:process.cwd(),env:process.env},()=>{})
  t.after(()=>p.dispose())
  let first='', second=''
  p.on('data',s=>{first+=s})
  await until(()=>p.driver.state==='idle')
  const pid=p.pid
  assert.match(first,/echo-tty true/)
  assert.match(p.snapshot(),new RegExp('echo-tty true '+pid))
  p.resize(87,21)
  p.on('data',s=>{second+=s})
  p.input('user draft')
  await until(()=>second.includes('user draft'))
  assert(first.includes('user draft'))
  const receipts=[]
  p.driver.deliver('A','ignore-me',s=>receipts.push(s))
  assert.deepEqual(receipts,['failed'])
  // The prompt is already in xterm's write queue before the human hands back.
  const write=p.screen.write.bind(p.screen)
  let delayed
  p.screen.write=(chunk,done)=>write(chunk,()=>{delayed=done})
  p.worker.emit('message',{data:'\x1b[2J\x1b[H› Ask Codex to do anything\r'})
  await until(()=>delayed)
  p.screen.write=write
  p.driver.release()
  delayed()
  assert.equal(p.driver.state,'input_guard')
  // Ask the isolated fixture for a new prompt after handback.
  p.write('\x15')
  await until(()=>p.driver.state==='idle')
  p.driver.deliver('A','ok-to-deliver',s=>receipts.push(s))
  await until(()=>first.includes('ok-to-deliver'))
  await until(()=>receipts.includes('working'))
  assert.deepEqual(receipts,['failed','submitted','working'])
  await until(()=>p.driver.state==='idle')
  assert.equal(p.pid,pid)
  assert(!first.includes('ignore-me'))
  const exit=once(p,'exit')
  p.close()
  await exit
  assert.equal(p.driver.state,'closing')
  assert.throws(()=>process.kill(pid,0))
})

test('a missing executable reports failure and leaves no usable input channel', {skip:process.platform!=='win32',timeout:8000},async t=>{
  const p=new Session('codex',{file:'D:\\not-a-real-ekko-executable.exe',args:[],cwd:process.cwd(),env:process.env},()=>{})
  t.after(()=>p.dispose())
  const [reason]=await once(p,'exit')
  assert.match(reason,/spawn|file|executable|not found|cannot|找不到|失败/i)
  assert.equal(p.driver.state,'closing')
})
