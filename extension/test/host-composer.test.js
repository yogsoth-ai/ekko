'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const path=require('node:path')
const theme=require('../theme-tokens')
const {attachPanel}=require('../panel')

function event() {
  const listeners=new Set()
  function subscribe(fn) {
    listeners.add(fn)
    return {dispose:()=>listeners.delete(fn)}
  }
  subscribe.fire=(...args)=>Promise.all([...listeners].map(fn=>fn(...args)))
  subscribe.count=()=>listeners.size
  return subscribe
}

function channel(api,host) {
  const sent=[], calls=[]
  const panel={active:true,onDidDispose:event(),onDidChangeViewState:event(),reveal(){this.active=true},
    webview:{postMessage:m=>{sent.push(m);return true},onDidReceiveMessage:event()}}
  const room={root:process.cwd(),history:new EventEmitter(),state:()=>({type:'state',messages:[]}),
    dispatch(actor,req){calls.push([actor,req]);return {outPath:req.outPath,bytes:12,markdown:'private'}}}
  const {handle}=attachPanel(api,panel,room,host)
  return {panel,sent,calls,handle,close:panel.onDidDispose.fire}
}

test('ready and theme changes publish only the latest tokens and dispose cancels pending reads',async t=>{
  const active=event(), config=event(), extensions=event()
  const api={window:{onDidChangeActiveColorTheme:active},workspace:{onDidChangeConfiguration:config},
    extensions:{onDidChange:extensions}}
  const reads=[]
  t.mock.method(theme,'readThemeTokens',()=>new Promise(resolve=>reads.push(resolve)))
  const {handle,sent,close,panel}=channel(api)
  await handle({type:'ready'})
  assert.equal(reads.length,1)
  await config.fire({affectsConfiguration:()=>false})
  assert.equal(reads.length,1)
  const newer=active.fire()
  const variables={'--ekko-hl-bold':'#c0ffee'}
  reads[1](variables)
  await newer
  reads[0]({})
  await Promise.resolve()
  assert.deepEqual(sent.filter(m=>m.type==='themeTokens'),[{type:'themeTokens',variables}])
  const next=config.fire({affectsConfiguration:key=>key==='workbench.colorTheme'})
  reads[2]({})
  await next
  assert.deepEqual(sent.at(-1),{type:'themeTokens',variables:{}})
  const last=extensions.fire()
  await close()
  reads[3](variables)
  await last
  assert.deepEqual(sent.at(-1).variables,{})
  for(const e of [active,config,extensions,panel.webview.onDidReceiveMessage,panel.onDidDispose])
    assert.equal(e.count(),0)
})

test('export uses only the chosen local Markdown file and never returns channel contents',async()=>{
  const outPath=path.resolve('chosen.md')
  let chosen
  const api={Uri:{file:fsPath=>({scheme:'file',fsPath})},window:{showSaveDialog:async()=>chosen}}
  const {handle,calls,sent,close}=channel(api)
  const req={type:'export',outPath:'untrusted.md',fromId:42}
  await handle(req)
  assert.deepEqual(calls,[])
  chosen={scheme:'https',fsPath:outPath}
  await handle(req)
  assert.deepEqual(calls,[])
  assert.equal(sent.at(-1).type,'error')
  chosen=api.Uri.file(outPath)
  await handle(req)
  assert.deepEqual(calls,[['human',{type:'export',outPath}]])
  assert.deepEqual(sent.at(-1),{type:'exported',outPath,bytes:12})
  const pending=handle(req)
  await close()
  await pending
  assert.equal(calls.length,1)
})
