'use strict'
const net=require('node:net')
const fs=require('node:fs')
const {socketEndpoint}=require('./platform')
function endpoint(root, opts) {
  return socketEndpoint(root, opts)
}
async function cleanStaleSocket(pipePath, {platform=process.platform, fsImpl=fs, connect=net.createConnection}={}) {
  if(platform==='win32') return false
  if(!fsImpl.existsSync(pipePath)) return false
  const alive=await new Promise(resolve=>{
    const probe=connect(pipePath)
    probe.setTimeout?.(500,()=>{probe.destroy?.();resolve(false)})
    probe.once('connect',()=>{probe.destroy?.();resolve(true)})
    probe.once('error',()=>{probe.destroy?.();resolve(false)})
  })
  if(alive) throw Object.assign(new Error('address already in use: '+pipePath),{code:'EADDRINUSE'})
  try { fsImpl.unlinkSync(pipePath) } catch {}
  return true
}
async function listen(room) {
  const pipe=endpoint(room.root)
  await cleanStaleSocket(pipe)
  const sockets=new Set()
  const server=net.createServer(socket=>{
    sockets.add(socket)
    socket.on('close',()=>sockets.delete(socket))
    socket.on('error',()=>socket.destroy())
    socket.setTimeout(5000,()=>socket.destroy())
    socket.setEncoding('utf8')
    let buffer=''
    socket.on('data',chunk=>{
      buffer+=chunk
      if(buffer.length>262144) return socket.destroy()
      if(!buffer.includes('\n')) return
      socket.removeAllListeners('data')
      try {
        const {token,request}=JSON.parse(buffer)
        const result=room.dispatch(room.authenticate(token),request)
        socket.end(JSON.stringify({result}))
      } catch(error) {
        socket.end(JSON.stringify({error:error.message}))
      }
    })
  })
  await new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(pipe,()=>{server.off('error',reject);resolve()})
  })
  return {
    pipe,
    close(){
      server.close()
      for(const s of sockets)s.destroy()
      if(process.platform!=='win32'){try{fs.unlinkSync(pipe)}catch{}}
    }
  }
}
module.exports={endpoint,listen,cleanStaleSocket}
