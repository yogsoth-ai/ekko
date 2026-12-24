#!/usr/bin/env node
'use strict'
const net=require('node:net')
const fs=require('node:fs')
const {createHash}=require('node:crypto')
function request(payload, env=process.env) {
  if (!env.EKKO_PIPE || !env.EKKO_SESSION) throw Error('Run inside an Ekko terminal. Open Ekko: Open Channel and start one with /new.')
  return new Promise((resolve,reject)=>{
    const socket = net.createConnection(env.EKKO_PIPE)
    socket.setEncoding('utf8')
    let response=''
    socket.on('error',reject)
    socket.setTimeout(10000,()=>socket.destroy(Error('No response from Ekko')))
    socket.on('connect',()=>socket.write(JSON.stringify({token:env.EKKO_SESSION,request:payload})+'\n'))
    socket.on('data',chunk=>{response+=chunk})
    socket.on('end',()=>{
      try {
        const data=JSON.parse(response)
        if (data.error) throw Error(data.error)
        resolve(data.result)
      } catch(error) { reject(error) }
    })
  })
}
async function run(args, env=process.env) {
  const [type, ...rest]=args
  if (['members','icons'].includes(type)) return request({type},env)
  if (type==='history'||type==='receipts') return request({type,before:rest.length?Number(rest[0]):undefined},env)
  if (type==='say') return request({type,body:rest[0]==='--stdin'?fs.readFileSync(0,'utf8'):rest.join(' ')},env)
  if (type==='new') {
    const [cli,...opts]=rest
    const req={type,cli}
    for(let i=0;i<opts.length;i+=2) {
      if(!['--name','--icon','--model','--prompt'].includes(opts[i])||opts[i+1]===undefined)throw Error('new CLI [--name ...] [--icon ...] [--model ...] [--prompt ...]')
      req[opts[i].slice(2)]=opts[i+1]
    }
    return request(req,env)
  }
  if (type==='edit'||type==='close') {
    const [name,...opts]=rest
    const {members}=await request({type:'members'},env)
    const me=createHash('sha256').update(env.EKKO_SESSION).digest('hex')
    const a=members.find(x=>!name||name==='self'?x.id===me:x.id===name||x.name===name.replace(/^@/,''))
    if(!a)throw Error('Unknown session')
    const req={type,id:a.id}
    for(let i=0;i<opts.length;i+=2){
      if(type!=='edit'||!['--name','--icon'].includes(opts[i])||!opts[i+1])throw Error('edit NAME --name NEW --icon ICON')
      req[opts[i].slice(2)]=opts[i+1]
    }
    return request(req,env)
  }
  throw Error('Expected members, history, icons, say, new, edit or close')
}
if(require.main===module) run(process.argv.slice(2)).then(result=>console.log(JSON.stringify(result))).catch(error=>{
  console.error('ekko:',error.message)
  process.exitCode=1
})
module.exports={run,request}
