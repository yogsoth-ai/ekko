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

function editorHost(t) {
  const commands=new Map(), context={}, warnings=[], opened=[]
  const api={
    commands:{
      registerCommand(name,fn){commands.set(name,fn);return {dispose:()=>commands.delete(name)}},
      executeCommand(cmd,key,value){assert.equal(cmd,'setContext');context[key]=value}
    },
    workspace:{
      onDidCloseTextDocument:event(),
      async openTextDocument({language,content}){
        const uri='untitled:'+opened.length
        const doc={language,text:content,uri:{scheme:'untitled',toString:()=>uri},
          positionAt:i=>i, getText(){return this.text}}
        opened.push(doc)
        return doc
      }
    },
    Selection:class {constructor(anchor,active){this.anchor=anchor;this.active=active}},
    window:{
      onDidChangeActiveTextEditor:event(),
      async showTextDocument(document){
        this.activeTextEditor={document}
        await this.onDidChangeActiveTextEditor.fire(this.activeTextEditor)
        return this.activeTextEditor
      },
      showWarningMessage(message){warnings.push(message);return api.choice},
      showErrorMessage:assert.fail
    }
  }
  const host=require('../host-composer').registerDraftCommands(api)
  t.after(()=>host.dispose())
  return {api,commands,context,warnings,opened,host,run:name=>commands.get('ekko.'+name)()}
}

const state={type:'composerState',ready:true,useHostSendKey:true,version:3}
const edit={type:'editDraft',version:3,text:'中文\n',selectionStart:1,selectionEnd:2}

test('commands follow only the active, ready composer and release all listeners',async t=>{
  const {api,host,context,run,commands}=editorHost(t)
  const a=channel(api,host), b=channel(api,host)
  b.panel.active=false
  await a.handle(state)
  await b.handle(state)
  assert.equal(context['ekko.composerReady'],true)
  assert.equal(context['ekko.useHostSendKey'],true)
  await run('sendDraft')
  await run('editDraft')
  assert.deepEqual(a.sent,[{type:'sendDraft',version:3},{type:'editDraft',version:3}])
  assert.deepEqual(b.sent,[])
  a.panel.active=false
  await a.panel.onDidChangeViewState.fire()
  assert.equal(context['ekko.composerReady'],false)
  b.panel.active=true
  await b.panel.onDidChangeViewState.fire()
  await run('sendDraft')
  assert.deepEqual(b.sent,[])
  await b.handle({...state,ready:false})
  await run('sendDraft')
  assert.deepEqual(b.sent,[])
  await b.handle({...state,version:5,useHostSendKey:false})
  assert.equal(context['ekko.useHostSendKey'],false)
  await run('editDraft')
  assert.deepEqual(b.sent,[{type:'editDraft',version:5}])
  await a.close()
  await b.close()
  assert.equal(context['ekko.composerReady'],false)
  assert.equal(b.panel.onDidChangeViewState.count(),0)
  host.dispose()
  assert.equal(api.workspace.onDidCloseTextDocument.count(),0)
  assert.equal(api.window.onDidChangeActiveTextEditor.count(),0)
  assert.equal(commands.size,0)
})

test('untitled Markdown round trip follows the bound URI, preserves selection and never sends',async t=>{
  const {api,host,context,run,opened}=editorHost(t)
  const a=channel(api,host), b=channel(api,host)
  await a.handle(state)
  await a.handle(edit)
  assert.equal(opened[0].language,'markdown')
  assert.equal(opened[0].text,edit.text)
  assert.equal(api.window.activeTextEditor.selection.anchor,1)
  assert.equal(api.window.activeTextEditor.selection.active,2)
  assert.equal(context['ekko.draftEditorActive'],true)
  a.panel.active=false
  await a.panel.onDidChangeViewState.fire()
  await b.handle(state)
  await api.window.showTextDocument({uri:{toString:()=> 'file:///other.md'}})
  assert.equal(context['ekko.draftEditorActive'],false)
  await run('restoreDraft')
  assert.deepEqual(a.sent,[])
  opened[0].text='修改\n\n'
  await api.window.showTextDocument(opened[0])
  await run('restoreDraft')
  assert.equal(a.panel.active,true)
  assert.deepEqual(a.sent,[{type:'restoreDraft',text:'修改\n\n',version:3,selectionStart:1,selectionEnd:2}])
  assert.deepEqual(b.sent,[])
  await api.workspace.onDidCloseTextDocument.fire(opened[0])
  assert.equal(context['ekko.draftEditorActive'],false)
  await run('restoreDraft')
  assert.equal(a.sent.length,1)
  assert.deepEqual(a.calls,[])
  await a.close()
  await b.close()
})

test('restore confirms intervening edits and rejects another change during confirmation',async t=>{
  const {api,host,run,warnings}=editorHost(t)
  const a=channel(api,host)
  await a.handle(edit)
  await a.handle({...state,version:4,ready:false})
  await run('restoreDraft')
  assert.equal(warnings.length,1)
  assert.deepEqual(a.sent,[])
  api.choice='替换'
  const pending=run('restoreDraft')
  await a.handle({...state,version:5,ready:false})
  await pending
  assert.deepEqual(a.sent,[])
  await run('restoreDraft')
  assert.equal(a.sent[0].version,5)
  await a.close()
})

test('closing the source leaves the document available for manual copy',async t=>{
  const {api,host,opened,run,warnings,context}=editorHost(t)
  const a=channel(api,host)
  await a.handle(edit)
  await a.close()
  await run('restoreDraft')
  assert.equal(opened[0].getText(),edit.text)
  assert.match(warnings.at(-1),/复制/)
  assert.deepEqual(a.sent,[])
  await api.workspace.onDidCloseTextDocument.fire(opened[0])
  assert.equal(context['ekko.draftEditorActive'],false)
})

test('late snapshots cannot rewind the draft or bypass confirmation after a Webview reload',async t=>{
  const {api,host,run,opened,warnings}=editorHost(t)
  const a=channel(api,host)
  await a.handle(state)
  await a.handle({...state,version:2})
  await a.handle({...edit,version:2})
  assert.equal(opened.length,0)
  await run('sendDraft')
  assert.equal(a.sent.at(-1).version,3)
  await a.handle(edit)
  await a.handle({type:'ready'})
  await a.handle(state)
  await run('restoreDraft')
  assert.equal(warnings.length,1)
  assert.equal(a.sent.some(m=>m.type==='restoreDraft'),false)
  await a.close()
})
