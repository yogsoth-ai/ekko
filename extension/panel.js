'use strict'

const {dropPaths,fileText,storeImage,clipboard}=require('./attachments')
const {attachComposer}=require('./host-composer')
const palettes=new Set(['base','accent','rollback'])

function attachPanel(api,panel,room,host) {
  const composer=attachComposer(api,panel,room.root,req=>room.dispatch('human',req),host)
  let current, disposed=false, paletteRevision=0
  const send=msg=>{if(!disposed) return panel.webview.postMessage(msg)}
  let loaded=new Set()
  const changed=new Set(), pending=new Set()
  function receipt(id) {
    if(loaded.has(id)) changed.add(id)
    else for(const page of pending) {
      if(page.messages.some(message=>message.id===id)) page.changed.add(id)
    }
  }
  room.history.on('receipt',receipt)
  async function postPage(page,updates=[]) {
    const view=loaded
    // A receipt may arrive while VS Code is still accepting this page.
    const entry={messages:page.messages,changed:new Set()}
    pending.add(entry)
    let posted
    try { posted=await send(page) }
    catch(error) {
      posted=false
      if(!disposed && view===loaded) console.warn('Ekko page:',error.message)
    } finally { pending.delete(entry) }
    if(disposed || view!==loaded) return
    if(posted===false) {
      for(const id of updates) changed.add(id)
      return
    }
    for(const message of page.messages) view.add(message.id)
    if(entry.changed.size) {
      for(const id of entry.changed) changed.add(id)
      return refresh()
    }
  }
  function refresh() {
    if(disposed || room.closed) return
    const state=room.state()
    // The webview updates existing receipts by ID only on state messages.
    const updates=[...changed]
    if(updates.length) {
      const recent=new Set(state.messages.map(message=>message.id))
      const older=updates.filter(id=>!recent.has(id))
      if(older.length) state.messages=room.history.byIds('human',older).concat(state.messages)
      changed.clear()
    }
    return postPage(state,updates)
  }
  function setPalette(key) {
    if(disposed || room.closed || !palettes.has(key)) return false
    send({type:'palette',key,revision:++paletteRevision})
    return true
  }
  function detach() {
    if(!current) return
    const {peer,data,exit}=current
    current=null
    peer.session.off('data',data)
    peer.session.off('exit',exit)
    peer.view.restore()
  }
  function open(req) {
    const {id,cols,rows}=req
    const peer=room.member(id).peer
    if(!peer.session) throw Error('请使用原终端操作此会话')
    detach()
    const data=chunk=>send({type:'nativeOutput',id,data:chunk})
    const exit=()=>{detach();send({type:'nativeClosed',id})}
    current={id,peer,data,exit}
    peer.session.embedded=true
    peer.session.resize(cols,rows)
    peer.session.on('data',data)
    peer.session.once('exit',exit)
    send({type:'nativeSnapshot',id,data:peer.session.snapshot()})
  }
  async function attach(req) {
    let files
    if(req.type==='pick') {
      const list=await api.window.showOpenDialog({
        defaultUri:api.Uri.file(room.root),canSelectFiles:!req.folder,canSelectFolders:!!req.folder,
        canSelectMany:true,openLabel:'插入路径'
      })
      if(!list?.length) return
      files=list.map(uri=>uri.fsPath)
    } else if(req.type==='drop') files=dropPaths(req.paths)
    else if(req.type==='image') files=[storeImage(room.root,req.png)]
    else if(req.pngOnly && req.destination==='terminal') {
      const target=current
      if(!target || target.id!==req.id) return
      const present=await clipboard(room.root,{pngOnly:true,checkOnly:true})
      if(present && current===target && !disposed)
        target.peer.session.input(room.member(req.id).cli==='codex'?'\x16':'\x1bv')
      return
    } else {
      const file=await clipboard(room.root,{pngOnly:req.pngOnly===true})
      if(!file) return
      files=[file]
    }
    if(disposed) return
    const text=fileText(files)
    if(req.destination==='terminal') {
      if(!current||current.id!==req.id) return
      current.peer.session.input('\x1b[200~'+text+'\x1b[201~')
    } else send({type:'insertPaths',destination:req.destination,text})
  }
  async function handle(req) {
    if(disposed || room.closed) return
    try {
      const handled=composer(req)
      if(handled) return await handled
      switch(req?.type) {
        case 'ready':
          loaded=new Set()
          pending.clear()
          changed.clear()
          return refresh()
        case 'openNative': return open(req)
        case 'hideNative': if (req.id===current?.id) detach();return
        case 'nativeResize':
          if(current && current.id===req.id) current.peer.session.resize(req.cols,req.rows)
          return
        case 'nativeInput':
          if(current && current.id===req.id && typeof req.data==='string') current.peer.session.input(req.data)
          return
        case 'pick': case 'drop': case 'image': case 'clipboard': return await attach(req)
        case 'history': return postPage(room.dispatch('human',req))
        case 'closeAll': return send({type:'closedAll',...room.dispatch('human',req)})
        case 'close': {
          const result=room.dispatch('human',req)
          if(req.all) return send({type:'closedAll',...result})
          return
        }
        default: room.dispatch('human',req)
      }
    } catch(error) {send({type:'error',message:error.message})}
  }
  const messages=panel.webview.onDidReceiveMessage(handle)
  const lifetime=panel.onDidDispose(()=>{
    disposed=true
    messages?.dispose?.()
    lifetime?.dispose?.()
    room.history.off('receipt',receipt)
    detach()
  })
  return {handle,refresh,setPalette}
}
module.exports={attachPanel}
