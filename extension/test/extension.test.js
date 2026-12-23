'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const Module=require('node:module')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {initialize}=require('../../skills/ekko-init/scripts/init.cjs')

test('activation opens only initialized trusted roots, restores a closed view and isolates multiple folders',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ekko-host-'))
  const folders=['a','b'].map(name=>({name,uri:{scheme:'file',fsPath:path.join(root,name)}}))
  for(const f of folders)fs.mkdirSync(f.uri.fsPath)
  initialize(folders[0].uri.fsPath)
  const panels=[],commands={},noop=()=>({dispose(){}})
  let scan
  const api={
    StatusBarAlignment:{Left:0},ViewColumn:{Active:1},Uri:{joinPath:(_,d)=>d},
    workspace:{isTrusted:false,workspaceFolders:folders,onDidGrantWorkspaceTrust:noop,onDidChangeWorkspaceFolders:noop,
      createFileSystemWatcher(){return {dispose(){},onDidCreate(f){scan=f;return noop()},onDidDelete:noop}}},
    commands:{registerCommand(id,f){commands[id]=f;return noop()}},
    window:{createStatusBarItem:()=>({hide(){},show(){},dispose(){}}),showInformationMessage(){},showErrorMessage:assert.fail,
      showQuickPick:async choices=>choices[1],
      createWebviewPanel(type,title){
        const dispose=[]
        const panel={title,onDidDispose(cb){dispose.push(cb)},dispose(){dispose.forEach(f=>f())},reveal(){this.revealed=true},
          webview:{asWebviewUri:uri=>uri.path,cspSource:'test',postMessage(m){panel.latest=m},onDidReceiveMessage(f){panel.receive=f}}}
        panels.push(panel)
        return panel
      }}
  }
  const context={subscriptions:[],extensionPath:__dirname,extensionUri:{path:'/extension',with:o=>o}}
  const original=Module._load
  try {
    Module._load=function(name,...args){return name==='vscode'?api:original.call(this,name,...args)}
    require('../extension').activate(context)
  } finally {Module._load=original}
  t.after(async()=>{
    for(const d of context.subscriptions)d.dispose()
    await new Promise(r=>setImmediate(r))
    fs.rmSync(root,{recursive:true,force:true})
  })
  await commands['ekko.open']()
  assert.equal(panels.length,0)
  api.workspace.isTrusted=true
  scan()
  await commands['ekko.open']()
  await panels[0].receive({type:'ready'})
  assert.equal(panels[0].latest.project,'a')
  await commands['ekko.open']()
  assert.equal(panels[0].revealed,true)
  panels[0].dispose()
  await commands['ekko.open']()
  assert.equal(panels.length,2)
  initialize(folders[1].uri.fsPath)
  scan()
  await commands['ekko.open']()
  await panels[2].receive({type:'ready'})
  assert.equal(panels[2].latest.project,'b')
})
