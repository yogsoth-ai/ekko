'use strict'

const path=require('node:path')
const fs=require('node:fs')
const {Session}=require('./session')
const {executable}=require('./launch')

function environment(identity,pipe,extensionRoot,base=process.env) {
  const skills = fs.existsSync(path.join(extensionRoot,'skills','ekko-chat')) ?
    path.join(extensionRoot,'skills') : path.resolve(extensionRoot,'..','skills')
  const dir=path.join(skills,'ekko-chat')
  const env={...base,...identity,TERM:'xterm-256color',COLORTERM:'truecolor',
    EKKO_PIPE:pipe,EKKO_CHAT:path.join(dir,'scripts','ekko.cjs'),EKKO_SKILL:path.join(dir,'SKILL.md')}
  for(const key of ['CODEX_THREAD_ID','CODEX_CI','CODEX_MANAGED_BY_NPM','CLAUDECODE',
    'CLAUDE_CODE_ENTRYPOINT','GEMINI_CLI','ELECTRON_RUN_AS_NODE','NODE_CHANNEL_FD','NODE_CHANNEL_SERIALIZATION_MODE'])
    delete env[key]
  return env
}

function mount(api,session,profile) {
  let current
  function attach({name,icon}) {
    const output=new api.EventEmitter()
    const title=new api.EventEmitter()
    const ended=new api.EventEmitter()
    let open=false
    const forward=data=>output.fire(data)
    const binding={name,icon,title,ended,detach(){
      session.off('data',forward)
      output.dispose()
      title.dispose()
      ended.dispose()
    }}
    const pty={
      onDidWrite:output.event,
      onDidChangeName:title.event,
      onDidClose:ended.event,
      open(dimensions){
        if(current!==binding || open || session.done) return
        open=true
        if(dimensions) pty.setDimensions(dimensions)
        session.on('data',forward)
        output.fire(session.snapshot())
        title.fire(binding.name)
      },
      handleInput(data){if(current===binding)session.input(data)},
      setDimensions(dimensions){
        if(current!==binding) return
        binding.dimensions=dimensions
        if(!session.embedded) session.resize(dimensions.columns,dimensions.rows)
      },
      close(){
        if(current!==binding) return
        current=undefined
        binding.detach()
        session.dispose()
      }
    }
    binding.tab=api.window.createTerminal({name,iconPath:new api.ThemeIcon(icon),pty,isTransient:true})
    const old=current
    current=binding
    if (old) {
      const active=api.window.activeTerminal===old.tab
      old.detach()
      old.tab.dispose()
      if(active) binding.tab.show(true)
    }
  }
  attach(profile)
  session.once('exit',()=>{
    const last=current
    current=undefined
    if(!last) return
    last.ended.fire()
    last.tab.dispose()
    last.detach()
  })
  return {
    get tab(){return current?.tab},
    show(){current?.tab.show()},
    restore(){
      session.embedded=false
      if(current?.dimensions) session.resize(current.dimensions.columns,current.dimensions.rows)
    },
    rename(next){
      if(!current) throw Error('终端已关闭')
      // VS Code exposes iconPath only at creation. Replace the display, never the CLI.
      if(next.icon!==current.icon) return attach(next)
      current.name=next.name
      current.title.fire(next.name)
    }
  }
}

function startTerminal(api,extensionRoot,pipe,agent,identity,changed,remove) {
  const {file,prefix}=executable(agent.cli)
  const session=new Session(agent.cli,{file,args:[...prefix,...agent.args],cwd:identity.EKKO_ROOT,
    initialTask:agent.args.at(-1),env:environment(identity,pipe,extensionRoot)},changed)
  try {
    const view=mount(api,session,agent)
    session.once('exit',reason=>{
      remove()
      if(reason) api.window.showWarningMessage('Ekko · '+agent.name+' · '+reason)
    })
    return {
      session,driver:session.driver,view,
      get detail(){return session.driver.state==='blocked'?'打开终端检查确认、登录或未识别的输入框':''},
      show:view.show,rename:view.rename,close:()=>session.close(),dispose:()=>session.dispose()
    }
  } catch(error) {
    session.dispose()
    throw error
  }
}
module.exports={mount,environment,startTerminal}
