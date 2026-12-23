'use strict'

// Native ConPTY and its reader thread live only as long as this CLI.
const pty = require('@lydell/node-pty')
let terminal
let stopping = false
function stop() {
  if (stopping) return
  stopping=true
  try { terminal?.kill() } catch {}
  setTimeout(()=>process.exit(0),1400)
}
process.once('disconnect',stop)
process.on('message',msg=>{
  if (stopping) return
  try {
    if(msg.type==='start' && !terminal) {
      const {file,args,cwd,env,cols,rows}=msg
      terminal=pty.spawn(file,args,{name:'xterm-256color',cwd,env,cols,rows})
      process.send({pid:terminal.pid})
      terminal.onData(data=>{if (process.connected) process.send({data})})
      terminal.onExit(({exitCode})=>{
        if (!process.connected) return process.exit(0)
        process.send({exitCode:exitCode??1},()=>process.exit(0))
      })
    } else if(msg.type==='write') {
      terminal.write(msg.data)
      if(msg.id && process.connected)process.send({written:msg.id})
    }
    else if(msg.type==='resize') terminal.resize(msg.cols,msg.rows)
    else if(msg.type==='stop') stop()
  } catch (err) {
    if (process.connected) process.send({error:err.message})
    stop()
  }
})
