'use strict'
const net=require('node:net')
const {createHash}=require('node:crypto')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
function endpoint(root) {
  const dir=fs.realpathSync.native(root)
  const key=createHash('sha256').update(process.platform==='win32'?dir.toLowerCase():dir).digest('hex')
  return process.platform==='win32'?'\\\\.\\pipe\\ekko-'+key:path.join(os.tmpdir(),'ekko-'+key+'.sock')
}
async function listen(room) {
  const pipe=endpoint(room.root)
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
  return {pipe,close(){server.close();for(const s of sockets)s.destroy()}}
}
module.exports={endpoint,listen}
