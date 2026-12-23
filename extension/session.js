'use strict'
const {fork} = require('node:child_process')
const {EventEmitter} = require('node:events')
const path = require('node:path')
const {Terminal} = require('@xterm/headless')
const {SerializeAddon} = require('@xterm/addon-serialize')
const {Driver,classify,interrupt} = require('./driver')

class Session extends EventEmitter {
  constructor(cli, {file,args,cwd,env}, changed) {
    super()
    this.cli=cli
    this.screen=new Terminal({cols:110,rows:32,scrollback:1500,allowProposedApi:true})
    this.serial=new SerializeAddon()
    this.screen.loadAddon(this.serial)
    this.driver=new Driver(cli,data=>this.write(data),changed)
    this.screen.onData(d=>this.write(d))
    this.worker=fork(path.join(__dirname,'pty-worker.js'),[],{
      execPath:process.versions.electron ? require('./launch').nodePath() : process.execPath,
      execArgv:[],windowsHide:true,stdio:['ignore','ignore','pipe','ipc']
    })
    this.worker.stderr.on('data',d=>{this.failure=String(d).slice(0,400)})
    this.worker.on('error',error=>this.finish(error.message))
    this.worker.on('exit',code=>this.finish(this.failure || (code?'终端进程退出 '+code:'')))
    this.worker.on('message',message=>{
      if (this.done) return
      if (message.pid) this.pid=message.pid
      if (message.error) this.failure=message.error
      if (message.exitCode !== undefined) this.finish(this.failure || (message.exitCode?'CLI 退出码 '+message.exitCode:''))
      if (message.data) {
        const chunk = message.data
        const seq=this.revision=(this.revision||0)+1
        this.screen.write(chunk,()=>{
          if(this.done) return
          this.emit('data',chunk)
          if(this.revision!==seq) return
          const buffer=this.screen.buffer.active
          const lines=[]
          for(let i=0;i<this.screen.rows;i++) lines.push(buffer.getLine(buffer.baseY+i)?.translateToString(true)||'')
          const frame=classify(cli,lines.join('\n'))
          if(this.closing && frame==='idle' && !this.quitSent) this.quit()
          else if(!this.closing) this.driver.screen(frame)
        })
      }
    })
    this.send({type:'start',file,args,cwd,env,cols:this.screen.cols,rows:this.screen.rows})
  }
  send(message) {
    if (this.done || !this.worker.connected) return
    this.worker.send(message,error=>{if (error) this.finish(error.message)})
  }
  snapshot() {
    return this.done ? '' : this.serial.serialize({scrollback:1500})
  }
  write(data) {
    this.send({type:'write',data})
  }
  input(data) {
    if (this.closing || this.done || typeof data!=='string') return
    // xterm answers device and focus queries separately from typed keys.
    if (/^\x1b\[(?:[IO]|\??\d+;\d+R|[?>][\d;]+c)$/.test(data)) return
    this.driver.input(data)
  }
  resize(cols,rows) {
    if (this.done || !Number.isInteger(cols) || !Number.isInteger(rows)) return
    cols=Math.min(500,Math.max(10,cols))
    rows=Math.min(240,Math.max(3,rows))
    if(cols===this.screen.cols && rows===this.screen.rows) return
    this.screen.resize(cols,rows)
    this.send({type:'resize',cols,rows})
  }
  quit() {
    this.quitSent=true
    this.write('/exit\r')
  }
  close() {
    if(this.done || this.closing) return
    const state=this.driver.state
    this.closing=true
    this.driver.end()
    if (state==='idle') this.quit()
    else if (state==='busy') this.write(interrupt(this.cli))
    else return this.dispose()
    this.timer=setTimeout(()=>this.dispose(),4000)
  }
  dispose() {
    if (this.done) return
    this.send({type:'stop'})
    this.finish('')
  }
  finish(reason) {
    if (this.done) return
    this.done=true
    clearTimeout(this.timer)
    this.driver.end()
    this.screen.dispose()
    if (this.worker.connected) this.worker.disconnect()
    this.emit('exit',reason)
    this.removeAllListeners()
  }
}
module.exports={Session}
