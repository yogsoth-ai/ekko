'use strict'
const path=require('node:path')
const theme=require('./theme-tokens')

function attachComposer(api,panel,root,dispatch,host) {
  let disposed=false, revision=0
  const send=msg=>{if(!disposed) return panel.webview.postMessage(msg)}
  async function syncTheme() {
    const version=++revision
    try {
      const variables=await theme.readThemeTokens(api)
      if(version===revision) await send({type:'themeTokens',variables})
    } catch(error) {
      if(!disposed && version===revision) console.warn('Ekko theme:',error.message)
    }
  }
  async function save() {
    const uri=await api.window.showSaveDialog({
      defaultUri:api.Uri.file(path.join(root,'ekko-channel.md')),
      filters:{Markdown:['md']},saveLabel:'导出频道'
    })
    if(!uri || disposed) return
    const outPath=uri.fsPath
    if(uri.scheme!=='file' || typeof outPath!=='string' || !path.isAbsolute(outPath) ||
       outPath.includes('\0') || !/\.md$/i.test(outPath)) throw Error('请选择本地 Markdown 文件 (.md)')
    const {bytes}=await dispatch({type:'export',outPath})
    return send({type:'exported',outPath,bytes})
  }
  const drafts=host?.bind(panel)
  const subscriptions=[
    drafts,
    api.window.onDidChangeActiveColorTheme?.(syncTheme),
    api.workspace?.onDidChangeConfiguration?.(e=>{
      if(e.affectsConfiguration('workbench.colorTheme')) return syncTheme()
    }),
    api.extensions?.onDidChange?.(syncTheme),
    panel.onDidDispose(()=>{
      disposed=true
      for(const sub of subscriptions) sub?.dispose?.()
    })
  ]
  return req=>{
    if(req?.type==='ready' && api.extensions) void syncTheme()
    if(req?.type==='export') return save()
    return drafts?.handle(req)
  }
}

function registerDraftCommands({window,workspace,commands,Selection}) {
  const drafts=new Map()
  let active
  const set=(key,value)=>commands.executeCommand?.('setContext','ekko.'+key,value)
  const current=()=>drafts.get(window.activeTextEditor?.document.uri.toString())
  const updateEditor=()=>set('draftEditorActive',!!current())
  function focus(source) {
    active=source
    set('composerReady',!!active?.ready)
    set('useHostSendKey',!!active?.useHostSendKey)
  }
  function request(type) {
    if(active?.panel.active && active.ready)
      return active.panel.webview.postMessage({type,version:active.version})
  }
  async function restore() {
    const draft=current()
    if(!draft) return
    const {source,selectionStart,selectionEnd}=draft
    if(!source) return window.showWarningMessage('来源频道已关闭，请手动复制草稿。')
    const {panel,version}=source
    if(version===undefined || version!==draft.version || source.load!==draft.load) {
      const load=source.load
      const choice=await window.showWarningMessage('频道草稿已更改，确认替换？',{modal:true},'替换')
      if(choice!=='替换' || draft!==current() || !draft.source) return
      if(source.version!==version || source.load!==load) return window.showWarningMessage('草稿再次更改，请重新回填。')
    }
    const text=window.activeTextEditor.document.getText()
    panel.reveal()
    return panel.webview.postMessage({type:'restoreDraft',text,version,selectionStart,selectionEnd})
  }
  function bind(panel) {
    const source={panel,load:0}
    const valid=version=>Number.isSafeInteger(version) && version>=(source.version??0)
    const blur=()=>{if(active===source) focus()}
    const view=panel.onDidChangeViewState?.(()=>{if(!panel.active) blur()})
    async function edit({version,text,selectionStart=0,selectionEnd=selectionStart}) {
      if(!panel.active || typeof text!=='string' || !valid(version) ||
         !Number.isSafeInteger(selectionStart) || !Number.isSafeInteger(selectionEnd) ||
         selectionStart<0 || selectionEnd<selectionStart || selectionEnd>text.length) return
      source.version=version
      const load=source.load
      const doc=await workspace.openTextDocument({language:'markdown',content:text})
      const key=doc.uri.toString()
      drafts.set(key,{source:source.closed?null:source,load,version,text,selectionStart,selectionEnd})
      try {
        const editor=await window.showTextDocument(doc,{preview:false})
        editor.selection=new Selection(doc.positionAt(selectionStart),doc.positionAt(selectionEnd))
        updateEditor()
      } catch(error) {
        drafts.delete(key)
        updateEditor()
        throw error
      }
    }
    return {
      handle(req) {
        if(req?.type==='ready') {
          blur()
          source.load++
          source.version=undefined
        }
        if(req?.type==='editDraft') return edit(req)
        if(req?.type!=='composerState') return
        if(!valid(req.version)) return true
        source.version=req.version
        source.ready=req.ready===true
        source.useHostSendKey=req.useHostSendKey===true
        if(panel.active) focus(source)
        else blur()
        return true
      },
      dispose() {
        view?.dispose()
        blur()
        source.closed=true
        for(const draft of drafts.values()) if(draft.source===source) draft.source=null
      }
    }
  }
  const subscriptions=[
    commands.registerCommand('ekko.sendDraft',()=>request('sendDraft')),
    commands.registerCommand('ekko.editDraft',()=>request('editDraft')),
    commands.registerCommand('ekko.restoreDraft',restore),
    window.onDidChangeActiveTextEditor?.(updateEditor),
    workspace.onDidCloseTextDocument?.(doc=>{
      if(drafts.delete(doc.uri.toString())) updateEditor()
    })
  ]
  return {bind,dispose(){
    for(const sub of subscriptions) sub?.dispose()
    drafts.clear()
    focus()
    updateEditor()
  }}
}

module.exports={attachComposer,registerDraftCommands}
