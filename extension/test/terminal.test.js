'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {mount, environment}=require('../terminal')
const {Driver}=require('../driver')
const path=require('node:path')

function editor() {
  const terminals=[]
  return {terminals,window:{createTerminal(options) {
    const term={...options,show(){this.visible=true},dispose(){this.disposed=true;this.pty.close()}}
    terminals.push(term)
    return term
  }},EventEmitter:class {
    callbacks=[]
    event=callback=>this.callbacks.push(callback)
    fire(data){for(const callback of this.callbacks)callback(data)}
    dispose(){this.callbacks.length=0}
  },ThemeIcon:class {constructor(id){this.id=id}}}
}

test('replacing the terminal icon keeps the same session, draft, title and first input lock',()=>{
  const api=editor()
  const session=new EventEmitter()
  const keys=[]
  const driver=session.driver=new Driver('codex',d=>keys.push(d),()=>{})
  let shutdown=0
  Object.assign(session,{snapshot:()=> 'current screen',resize(){}, input:d=>driver.input(d),dispose:()=>shutdown++})
  const tab=mount(api,session,{name:'Vega',icon:'beaker'})
  const first=api.terminals[0]
  let title='',original='',replacement=''
  first.pty.onDidChangeName(n=>title=n)
  first.pty.onDidWrite(s=>original+=s)
  first.pty.open({columns:110,rows:32})
  tab.rename({name:'Reed',icon:'beaker'})
  assert.equal(title,'Reed')
  assert.equal(api.terminals.length,1)
  first.pty.handleInput('manual')
  tab.rename({name:'Reed',icon:'code'})
  assert.equal(shutdown,0)
  assert(first.disposed)
  const second=api.terminals[1]
  assert.equal(second.name,'Reed')
  assert.equal(second.iconPath.id,'code')
  second.pty.onDidWrite(s=>replacement+=s)
  second.pty.open()
  session.emit('data',' live')
  assert.equal(original,'current screen')
  assert.equal(replacement,'current screen live')
  first.pty.handleInput('stale')
  second.pty.handleInput(' draft')
  assert.deepEqual(keys,['manual',' draft'])
  assert.equal(driver.state,'input_guard')
  tab.show()
  assert(second.visible)
  second.pty.close()
  assert.equal(shutdown,1)
})
test('only managed CLI processes inherit the project endpoint and skill',()=>{
  const root=path.resolve(__dirname,'../..')
  const env=environment({EKKO_ROOT:'D:\\tmp',EKKO_SESSION:'one'},'pipe',path.join(root,'extension'),{CODEX_THREAD_ID:'prior',ELECTRON_RUN_AS_NODE:'1',VSCODE_IPC_HOOK_CLI:'abc',PATH:'bins'})
  assert.equal(env.EKKO_PIPE,'pipe')
  assert.equal(env.EKKO_SESSION,'one')
  assert(!env.CODEX_THREAD_ID && !env.ELECTRON_RUN_AS_NODE)
  assert.equal(env.PATH,'bins')
  assert.equal(env.EKKO_CHAT,path.join(root,'skills','ekko-chat','scripts','ekko.cjs'))
  assert.equal(env.EKKO_SKILL,path.join(root,'skills','ekko-chat','SKILL.md'))
})
