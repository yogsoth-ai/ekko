'use strict'
const vscode=require('vscode')
const path=require('node:path')
const fs=require('node:fs')
const {Room}=require('./room')
const {listen}=require('./bridge')
const {startTerminal}=require('./terminal')
const {render}=require('./view')
const {attachPanel}=require('./panel')
const {attachComposer,registerDraftCommands}=require('./host-composer')
const {ensureDaemon}=require('./daemon-client')

function attachResidentPanel(panel,client,initialState,root,host) {
  const composer=attachComposer(vscode,panel,root,req=>client.rpc(req),host)
  let latest=initialState, currentId=null, disposed=false
  const send=msg=>{if(!disposed) return panel.webview.postMessage(msg)}
  const onState=frame=>{latest=frame.state;send(latest)}
  const onOutput=frame=>{if(frame.sessionId===currentId)send({type:'nativeOutput',id:frame.sessionId,data:frame.data})}
  const onExit=frame=>{if(frame.sessionId===currentId){currentId=null;send({type:'nativeClosed',id:frame.sessionId})}}
  client.on('state',onState)
  client.on('pty.output',onOutput)
  client.on('pty.exit',onExit)
  const messages=panel.webview.onDidReceiveMessage(async req=>{
    if(disposed) return
    try {
      const handled=composer(req)
      if(handled) return await handled
      if(req?.type==='ready') return send(latest)
      if(req?.type==='openNative') {
        if(currentId && currentId!==req.id) await client.detach(currentId).catch(()=>{})
        currentId=req.id
        const snap=await client.attach(req.id,{cols:req.cols,rows:req.rows,focus:true})
        return send({type:'nativeSnapshot',id:req.id,data:snap.snapshot})
      }
      if(req?.type==='hideNative') {
        if(currentId===req.id){currentId=null;await client.detach(req.id).catch(()=>{})}
        return
      }
      if(req?.type==='nativeResize' && currentId===req.id) return client.resize(req.id,req.cols,req.rows)
      if(req?.type==='nativeInput' && currentId===req.id && typeof req.data==='string') return client.input(req.id,req.data)
      if(req?.type==='history') return send(await client.rpc(req))
      await client.rpc(req)
    } catch(error) {send({type:'error',message:error.message})}
  })
  const lifetime=panel.onDidDispose(()=>{
    disposed=true
    messages?.dispose?.()
    lifetime?.dispose?.()
    client.off('state',onState)
    client.off('pty.output',onOutput)
    client.off('pty.exit',onExit)
    if(currentId){client.detach(currentId).catch(()=>{});currentId=null}
  })
  return {refresh(){send(latest)}}
}

function activate(context) {
  const api=vscode
  const projects=new Map()
  const {window,workspace,commands}=api
  const host=registerDraftCommands(api)
  context.subscriptions.push(host)
  const key=root=>path.resolve(root).toLowerCase()
  const ready=folder=>{
    if(!folder || folder.uri.scheme!=='file' || !workspace.isTrusted) return false
    const dir=path.join(folder.uri.fsPath,'channel')
    return fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory() &&
      fs.lstatSync(path.join(dir,'ekko.db'),{throwIfNoEntry:false})?.isFile()
  }
  const report=e=>window.showErrorMessage('Ekko · '+e.message)
  function attachmentRoot(root) {
    const dir=path.join(root,'channel','attachments')
    const stat=fs.lstatSync(dir,{throwIfNoEntry:false})
    if(stat && (stat.isSymbolicLink() || !stat.isDirectory())) return null
    return api.Uri.file(dir)
  }
  function webviewResources(uri,root) {
    const roots=['media','node_modules/@vscode/codicons/dist','node_modules/@xterm/xterm','node_modules/@xterm/addon-fit/lib'].map(d=>api.Uri.joinPath(uri,d))
    const attachments=attachmentRoot(root)
    if(attachments) roots.push(attachments)
    return {roots,attachments}
  }
  async function initializeResident(folder) {
    const root=folder.uri.fsPath
    const {client,welcome}=await ensureDaemon(root,{extensionRoot:context.extensionPath})
    const initial=await client.subscribe()
    let panel
    function show() {
      if(panel) return panel.reveal()
      const uri=context.extensionUri
      panel=window.createWebviewPanel('ekko.channel','Ekko · '+folder.name,api.ViewColumn.Active,{
        enableScripts:true,retainContextWhenHidden:true,
        localResourceRoots:['media','node_modules/@vscode/codicons/dist','node_modules/@xterm/xterm','node_modules/@xterm/addon-fit/lib']
          .map(d=>api.Uri.joinPath(uri,d))
      })
      panel.onDidDispose(()=>{panel=null})
      attachResidentPanel(panel,client,initial.state,root,host)
      panel.webview.html=render(panel.webview,uri)
    }
    function dispose() {
      panel?.dispose()
      // Detach only: keep the resident daemon and all agent PTYs alive across window reloads.
      client.disconnect()
    }
    return {resident:true,daemonPid:welcome.pid,client,show,dispose}
  }
  async function initialize(folder) {
    if(process.env.EKKO_RESIDENT_DAEMON==='1') return initializeResident(folder)
    const root=folder.uri.fsPath
    let bridge,panel,connection,timer
    function changed() {
      if(!panel || timer) return
      timer=setTimeout(()=>{
        timer=null
        try { connection?.refresh() } catch(error) { report(error) }
      },25)
    }
    const room=new Room(root,(...args)=>startTerminal(api,context.extensionPath,bridge.pipe,...args),changed)
    try {bridge=await listen(room)}
    catch(error) {
      room.dispose()
      if(error.code==='EADDRINUSE') throw Error('项目已在另一个 VS Code 窗口中打开 Ekko')
      throw error
    }
    function show() {
      if(panel) return panel.reveal()
      const uri=context.extensionUri
      panel=window.createWebviewPanel('ekko.channel','Ekko · '+folder.name,api.ViewColumn.Active,{
        enableScripts:true,retainContextWhenHidden:true,
        localResourceRoots:['media','node_modules/@vscode/codicons/dist','node_modules/@xterm/xterm','node_modules/@xterm/addon-fit/lib']
          .map(d=>api.Uri.joinPath(uri,d))
      })
      panel.onDidDispose(()=>{panel=null;connection=null})
      connection=attachPanel(api,panel,room,host)
      panel.webview.html=render(panel.webview,uri)
    }
    function dispose() {
      panel?.dispose()
      clearTimeout(timer)
      bridge.close()
      room.dispose()
    }
    return {room,show,dispose}
  }
  function ensure(folder) {
    const id=key(folder.uri.fsPath)
    if(!projects.has(id)) projects.set(id,initialize(folder).catch(e=>{projects.delete(id);throw e}))
    return projects.get(id)
  }
  function forget(folder) {
    const id=key(folder.uri.fsPath)
    const existing=projects.get(id)
    projects.delete(id)
    existing?.then(p=>p.dispose(),()=>{})
  }
  const folders=()=>workspace.workspaceFolders||[]
  function discover() {
    for(const f of folders()) if(ready(f)) ensure(f).catch(report)
  }
  const status=window.createStatusBarItem(api.StatusBarAlignment.Left,50)
  status.text='$(terminal) Ekko'
  status.tooltip='打开项目频道'
  status.command='ekko.open'
  function scan() {
    discover()
    if(folders().some(ready)) status.show()
    else status.hide()
  }
  async function open() {
    const available=folders().filter(ready)
    if(!available.length) return window.showInformationMessage('请在受信任的本地项目里运行 ekko-init，然后打开频道。')
    const folder=available.length===1?available[0]:(await window.showQuickPick(
      available.map(f=>({label:f.name,description:f.uri.fsPath,folder:f})),{title:'选择 Ekko 项目'}))?.folder
    if(folder) (await ensure(folder)).show()
  }
  async function release() {
    const tab=window.activeTerminal
    if(!tab)return
    for(const pending of projects.values()) {
      const entry=await pending
      if(!entry.room)continue
      const {room}=entry
      const a=[...room.agents.values()].find(a=>a.peer?.view.tab===tab)
      if(!a)continue
      if(!['manual','input_guard'].includes(a.peer.driver.state))return
      const choice=await window.showWarningMessage('确认 '+a.name+' 的输入框已清空，可以交还终端？',{modal:true},'交还')
      if(choice==='交还' && !room.closed && a.peer.view.tab===tab) room.dispatch('human',{type:'release',id:a.id})
      return
    }
  }
  const watch=workspace.createFileSystemWatcher('**/channel/ekko.db',false,true,false)
  context.subscriptions.push(status,watch,
    watch.onDidCreate(scan),
    watch.onDidDelete(()=>{for(const f of folders())if(!ready(f))forget(f);scan()}),
    workspace.onDidChangeWorkspaceFolders(e=>{for(const f of e.removed)forget(f);scan()}),
    workspace.onDidGrantWorkspaceTrust(scan),
    commands.registerCommand('ekko.open',()=>open().catch(report)),
    commands.registerCommand('ekko.release',()=>release().catch(report)),
    {dispose(){for(const p of projects.values())p.then(v=>v.dispose(),()=>{});projects.clear()}})
  scan()
}
module.exports={activate}
