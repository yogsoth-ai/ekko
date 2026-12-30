'use strict'
const {fork} = require('node:child_process')
const {EventEmitter} = require('node:events')
const path = require('node:path')
const {Terminal} = require('@xterm/headless')
const {SerializeAddon} = require('@xterm/addon-serialize')
const {Driver,classify,interrupt} = require('./driver')

const {TerminalReplies} = require('./terminal-replies')

class Session extends EventEmitter {
  constructor(cli, {file,args,cwd,env,initialTask}, changed) {
    super()
    this.cli=cli
    this.changed=changed
    this.screen=new Terminal({cols:110,rows:32,scrollback:1500,allowProposedApi:true})
    this.serial=new SerializeAddon()
    this.screen.loadAddon(this.serial)
    this.writeId=0
    this.driver=new Driver(cli,(data,ack)=>this.write(data,ack),changed,{initialTask})
    this.replies=new TerminalReplies(data=>this.driver.input(data))
    this.screen.onData(d=>this.write(d))
    this.worker=fork(path.join(__dirname,'pty-worker.js'),[],{
      execPath:process.versions.electron ? require('./launch').nodePath() : process.execPath,
      execArgv:[],windowsHide:true,stdio:['ignore','ignore','pipe','ipc']
    })
    this.worker.stderr.on('data',d=>{this.failure=String(d).slice(0,400)})
    this.worker.on('error',error=>this.finish(error.message))
    this.worker.on('exit',code=>this.finish(this.failure || (code?'终端进程退出 '+code:'')))
    this.worker.on('disconnect',()=>this.finish(this.failure || '终端连接已断开'))
    this.worker.on('message',message=>{
      if (this.done) return
      if (message.pid) this.pid=message.pid
      if (message.error) return this.finish(message.error)
      if (message.written && this.receipt?.id===message.written) {
        const {ack}=this.receipt
        this.receipt=null
        ack()
      }
      if (message.exitCode !== undefined) this.finish(this.failure || (message.exitCode?'CLI 退出码 '+message.exitCode:''))
      if (message.data) {
        const chunk = message.data
        const inputEpoch=this.driver.inputEpoch
        const seq=this.revision=(this.revision||0)+1
        this.screen.write(chunk,()=>{
          if(this.done) return
          this.emit('data',chunk)
          if(this.revision!==seq || this.driver.inputEpoch!==inputEpoch) return
          const buffer=this.screen.buffer.active
          const lines=[]
          for(let i=0;i<this.screen.rows;i++) lines.push(buffer.getLine(buffer.baseY+i)?.translateToString(true)||'')
          const text=lines.join('\n')
          const frame=classify(cli,text,buffer.cursorY)
          this.lastFrame=frame
          if(this.closing && !this.closeFailed && frame==='idle' && !this.quitSent) this.quit()
          else if(!this.closing) this.driver.screen(frame,text)
        })
      }
    })
    this.send({type:'start',file,args,cwd,env,cols:this.screen.cols,rows:this.screen.rows})
  }
  send(message) {
    if (this.done) return
    if (!this.worker.connected) return this.finish('终端连接已断开')
    this.worker.send(message,error=>{if (error) this.finish(error.message)})
  }
  snapshot() {
    return this.done ? '' : this.serial.serialize({scrollback:1500})
  }
  write(data,ack) {
    if (this.done) return ack?.(Error('终端已关闭'))
    const id=ack ? ++this.writeId : undefined
    if (ack) this.receipt={id,ack}
    this.send({type:'write',data,id})
  }
  input(data) {
    if (this.closing || this.done || typeof data!=='string') return
    this.replies.push(data)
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
    if (this.done || this.closing) return
    const state=this.driver.state
    this.closing=true
    this.driver.end()
    this.beginClose(state)
  }
  retryClose(force=false) {
    if (this.done || !this.closeFailed) throw Error('会话未处于关闭失败状态')
    this.closeFailed=false
    this.changed()
    this.beginClose(this.lastFrame,force)
  }
  beginClose(state,force=false) {
    this.quitSent=force
    const action=force ? 'stop' : state==='idle' ? 'quit' : state==='busy' ? 'interrupt' : 'wait'
    this.timer=setTimeout(()=>{
      this.closeFailed=true
      console.warn(JSON.stringify({event:'close_failed',cli:this.cli,pid:this.pid,action,timeoutMs:4000}))
      this.changed()
    },4000)
    if (force) this.send({type:'stop'})
    else if (state==='idle') this.quit()
    else if (state==='busy') this.write(interrupt(this.cli))
  }
  dispose() {
    if (this.done) return
    this.send({type:'stop'})
    this.finish('')
  }
  finish(reason) {
    if (this.done) return
    this.done=true
    this.receipt=null
    clearTimeout(this.timer)
    this.driver.end()
    this.replies.dispose()
    this.screen.dispose()
    if (this.worker.connected) this.worker.disconnect()
    this.emit('exit',reason)
    this.removeAllListeners()
  }
}
module.exports={Session}
