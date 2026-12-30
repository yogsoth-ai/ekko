'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {EventEmitter} = require('node:events')
const child = require('node:child_process')

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR7kAAAAASUVORK5CYII='

// Replay the Windows VS Code 1.151 event for registered PNG without CF_DIB.
function webview() {
  const sent = [], elements = new Map()
  function element(id) {
    if (!elements.has(id)) elements.set(id,{id,addEventListener(type,fn){this[type]=fn}})
    return elements.get(id)
  }
  const window = {ekkoPost:m=>sent.push(JSON.parse(JSON.stringify(m))),addEventListener(type,fn){this[type]=fn}}
  const observer = class {observe(){}}
  vm.runInNewContext(fs.readFileSync(require.resolve('../media/native.js'),'utf8'),{
    window, document:{getElementById:element}, navigator:{platform:'Win32'},
    MutationObserver:observer, ResizeObserver:observer
  })
  function paste(id, types=[], trusted=true) {
    let prevented = false
    element(id).paste({isTrusted:trusted,clipboardData:{files:[],types},
      preventDefault(){prevented=true},stopPropagation(){}})
    return prevented
  }
  return {sent,paste,element}
}

test('Windows empty trusted paste requests PNG only, without swallowing text or HTML',()=>{
  const {paste, sent, element} = webview()
  assert.equal(paste('draft',['text/plain']),false)
  assert.equal(paste('prompt',['text/html']),false)
  assert.equal(paste('draft',[],false),false)
  assert.equal(paste('draft'),true)
  assert.equal(paste('prompt'),true)
  element('draft').keydown({key:'v',altKey:true,preventDefault(){},stopPropagation(){}})
  assert.deepEqual(sent,[
    {type:'clipboard',destination:'draft',pngOnly:true},
    {type:'clipboard',destination:'prompt',pngOnly:true},
    {type:'clipboard',destination:'draft'}
  ])
})

test('PNG-only clipboard inserts the quoted path and empty paste does nothing', {
  skip:process.platform!=='win32'
}, async t=>{
  // Substitute only the OS clipboard. Execute the real PowerShell reader against
  // a private WinForms data object. No system clipboard access, even on failure.
  const root=fs.mkdtempSync(path.join(__dirname,'clipboard-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const execFile=child.execFile
  let payload=Buffer.concat([Buffer.from(png,'base64'),Buffer.alloc(4)]).toString('base64')
  const execute = require('node:util').promisify(execFile)
  child.execFile=(program,args,opts,done)=>{
    const script=args.at(-1).replaceAll('[Windows.Forms.Clipboard]::GetDataObject()', '$fixture')
    assert.doesNotMatch(script,/Clipboard\]::/i)
    const setup=[
      'Add-Type -AssemblyName System.Windows.Forms',
      '$fixture=New-Object Windows.Forms.DataObject',
      payload ? '$fixture.SetData("PNG",$false,[IO.MemoryStream]::new([Convert]::FromBase64String("'+payload+'")))' : ''
    ]
    execute(program,[...args.slice(0,-1),[...setup,script].join('\n')],opts).then(r=>done(null,r),done)
  }
  t.after(()=>{child.execFile=execFile})
  const {attachPanel}=require('../panel')
  const messages=[], keys=[]
  const session=Object.assign(new EventEmitter(),{input:key=>keys.push(key),snapshot(){},resize(){}})
  const agent={cli:'codex',peer:{session,view:{restore(){}}}}
  const room={root,history:new EventEmitter(),member:()=>agent}
  const panel={onDidDispose(){},webview:{onDidReceiveMessage(){},postMessage:m=>messages.push(m)}}
  const {handle}=attachPanel({window:{},workspace:{},extensions:{}},panel,room)
  const {paste,sent}=webview()
  paste('draft')
  await handle(sent[0])
  assert.equal(messages[0]?.type,'insertPaths',JSON.stringify(messages))
  const file=messages[0].text.slice(1,-1)
  assert.equal(path.dirname(file),path.join(root,'channel','attachments'))
  assert.equal(fs.readFileSync(file,'base64'),png)
  await handle({type:'openNative',id:'one',cols:80,rows:24})
  const request={type:'clipboard',destination:'terminal',pngOnly:true,id:'one'}
  await handle(request)
  assert.deepEqual(keys,['\x16'])
  const inFlight=handle(request)
  await handle({type:'hideNative',id:'one'})
  await handle({type:'openNative',id:'two',cols:80,rows:24})
  await inFlight
  assert.deepEqual(keys,['\x16'])
  agent.cli='claude'
  request.id='two'
  await handle(request)
  assert.deepEqual(keys,['\x16','\x1bv'])
  payload=null
  await handle(request)
  await handle(sent[0])
  assert.deepEqual(keys,['\x16','\x1bv'])
  assert.deepEqual(messages.map(m=>m.type),['insertPaths','nativeSnapshot','nativeSnapshot'])
  assert.equal(fs.readdirSync(path.dirname(file)).filter(f=>f.endsWith('.png')).length,1)
})
