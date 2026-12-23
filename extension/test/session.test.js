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

test('two displays can drive one real TTY, human typing wins, and exit removes the session', {skip:process.platform!=='win32',timeout:18000},async t=>{
  const script = [
    'process.stdin.setRawMode(true)',
    'console.log("echo-tty", process.stdout.isTTY, process.pid)',
    'console.log("› Ask Codex to do anything")',
    'process.stdin.on("data", b=>{',
    '  if (b.toString().includes("/exit")) process.exit(0)',
    '  console.log("observed:",JSON.stringify(b.toString()))',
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
  p.driver.release()
  p.driver.deliver('A','ok-to-deliver',s=>receipts.push(s))
  await until(()=>first.includes('ok-to-deliver'))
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
