'use strict'

const {dropPaths,fileText,storeImage,clipboard}=require('./attachments')

function attachPanel(api,panel,room) {
  let current, disposed=false
  const send=msg=>{if(!disposed) return panel.webview.postMessage(msg)}
  const refresh=()=>{if(!disposed && !room.closed)send(room.state())}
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
    else files=[await clipboard(room.root)]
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
      switch(req?.type) {
        case 'ready': return refresh()
        case 'openNative': return open(req)
        case 'hideNative': if (req.id===current?.id) detach();return
        case 'nativeResize':
          if(current && current.id===req.id) current.peer.session.resize(req.cols,req.rows)
          return
        case 'nativeInput':
          if(current && current.id===req.id && typeof req.data==='string') current.peer.session.input(req.data)
          return
        case 'pick': case 'drop': case 'image': case 'clipboard': return await attach(req)
        case 'access': {
          if(room.fullAccess) room.fullAccess=false
          else {
            const yes='启用最高权限'
            const choice=await api.window.showWarningMessage(
              '允许此项目中新启动的 Agent 绕过 CLI 审批和沙箱？它们也能启动同权限的同伴。',
              {modal:true,detail:room.root+' · 已运行的会话保持原有权限。'},yes)
            if(disposed || room.closed) return
            room.fullAccess=choice===yes
          }
          return refresh()
        }
        case 'history': return send(room.dispatch('human',req))
        default: room.dispatch('human',req)
      }
    } catch(error) {send({type:'error',message:error.message})}
  }
  panel.webview.onDidReceiveMessage(handle)
  panel.onDidDispose(()=>{disposed=true;detach()})
  return {handle,refresh}
}
module.exports={attachPanel}
