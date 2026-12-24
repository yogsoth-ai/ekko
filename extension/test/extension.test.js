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

test('resident daemon mode detaches on extension dispose and reconnects to the same daemon', async t => {
  const { endpoint } = require('../bridge')
  const { DaemonClient } = require('../daemon-client')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-res-host-'))
  const proj = path.join(root, 'proj')
  fs.mkdirSync(proj)
  initialize(proj)
  const prevEnv = process.env.EKKO_RESIDENT_DAEMON
  process.env.EKKO_RESIDENT_DAEMON = '1'
  let daemonPid
  t.after(async () => {
    if (prevEnv === undefined) delete process.env.EKKO_RESIDENT_DAEMON
    else process.env.EKKO_RESIDENT_DAEMON = prevEnv
    try {
      const cleanup = new DaemonClient(endpoint(proj))
      await cleanup.connect()
      await cleanup.shutdown()
      cleanup.disconnect()
      await new Promise(r => setTimeout(r, 150))
    } catch {}
    if (daemonPid) { try { process.kill(daemonPid) } catch {} }
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch {}
  })

  function bootHost() {
    const panels = [], commands = {}, noop = () => ({ dispose() {} })
    const api = {
      StatusBarAlignment: { Left: 0 }, ViewColumn: { Active: 1 }, Uri: { joinPath: (_, d) => d },
      workspace: {
        isTrusted: true,
        workspaceFolders: [{ name: 'proj', uri: { scheme: 'file', fsPath: proj } }],
        onDidGrantWorkspaceTrust: noop,
        onDidChangeWorkspaceFolders: noop,
        createFileSystemWatcher() { return { dispose() {}, onDidCreate: noop, onDidDelete: noop } }
      },
      commands: { registerCommand(id, f) { commands[id] = f; return noop() } },
      window: {
        createStatusBarItem: () => ({ hide() {}, show() {}, dispose() {} }),
        showInformationMessage() {},
        showErrorMessage: assert.fail,
        createWebviewPanel(type, title) {
          const dispose = []
          const panel = {
            title,
            onDidDispose(cb) { dispose.push(cb) },
            dispose() { dispose.forEach(f => f()) },
            reveal() { this.revealed = true },
            webview: {
              asWebviewUri: uri => uri.path,
              cspSource: 'test',
              postMessage(m) { panel.latest = m },
              onDidReceiveMessage(f) { panel.receive = f }
            }
          }
          panels.push(panel)
          return panel
        }
      }
    }
    const context = { subscriptions: [], extensionPath: path.resolve(__dirname, '..'), extensionUri: { path: '/extension', with: o => o } }
    const original = Module._load
    delete require.cache[require.resolve('../extension')]
    try {
      Module._load = function (name, ...args) { return name === 'vscode' ? api : original.call(this, name, ...args) }
      require('../extension').activate(context)
    } finally { Module._load = original }
    return { panels, commands, context }
  }

  const host1 = bootHost()
  await host1.commands['ekko.open']()
  await host1.panels[0].receive({ type: 'ready' })
  assert.equal(host1.panels[0].latest.project, 'proj')

  const probe1 = new DaemonClient(endpoint(proj))
  const w1 = await probe1.connect()
  daemonPid = w1.pid
  probe1.disconnect()

  // Simulate VS Code Reload Window: dispose Extension Host subscriptions.
  for (const d of host1.context.subscriptions) d.dispose()
  await new Promise(r => setTimeout(r, 120))

  // Daemon MUST stay alive across host reload!
  assert.doesNotThrow(() => process.kill(daemonPid, 0))

  // Re-activating extension reconnects cleanly to the exact same daemon PID.
  const host2 = bootHost()
  await host2.commands['ekko.open']()
  await host2.panels[0].receive({ type: 'ready' })
  assert.equal(host2.panels[0].latest.project, 'proj')
  const probe2 = new DaemonClient(endpoint(proj))
  const w2 = await probe2.connect()
  assert.equal(w2.pid, daemonPid)
  probe2.disconnect()
  for (const d of host2.context.subscriptions) d.dispose()
})
