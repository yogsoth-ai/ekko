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
function parseSay(rest) {
  const req={type:'say'}
  let i=0
  while(i<rest.length) {
    const arg=rest[i]
    if(arg==='--') { i++; break }
    if(arg==='--stdin') { req.body=fs.readFileSync(0,'utf8'); return req }
    if(arg==='--public') { req.visibility='public'; i++; continue }
    if(['--note','--notice','--progress','--question','--lookup'].includes(arg)) {
      req.kind=arg.slice(2); req.visibility='public'; i++; continue
    }
    if(arg==='--all') { req.all=true; req.kind='all'; i++; continue }
    if(arg==='--soft') { req.soft=true; i++; continue }
    if(arg==='--urgent') { req.urgent=true; i++; continue }
    if(['--topic','--version','--request'].includes(arg)) {
      if(rest[i+1]===undefined) throw Error('say missing value for '+arg)
      req[arg==='--request'?'requestId':arg.slice(2)]=rest[i+1]
      i+=2; continue
    }
    break
  }
  req.body=rest[i]==='--stdin'?fs.readFileSync(0,'utf8'):rest.slice(i).join(' ')
  return req
}
function parseIdOrTask(value) {
  if(!value) throw Error('Expected claim id or task key')
  return /^\d+$/.test(value)?{claimId:Number(value)}:{taskKey:value}
}
async function run(args, env=process.env) {
  const [type, ...rest]=args
  if (type==='confirm-turn') {
    if (rest.length) throw Error('confirm-turn takes no arguments')
    return request({type},env)
  }
  if (['members','icons'].includes(type)) return request({type},env)
  if (type==='history'||type==='receipts') return request({type,before:rest.length?Number(rest[0]):undefined},env)
  if (type==='say') return request(parseSay(rest),env)
  if (type==='claims') {
    const filter={}
    for(let i=0;i<rest.length;i+=2) {
      if(!['--state','--topic','--owner'].includes(rest[i])||rest[i+1]===undefined)
        throw Error('claims [--state ...] [--topic ...] [--owner ...]')
      filter[rest[i]==='--owner'?'ownerId':rest[i].slice(2)]=rest[i+1]
    }
    return request({type:'claims',filter},env)
  }
  if (type==='claim') {
    const [taskKey,...opts]=rest
    if(!taskKey) throw Error('claim TASK [--topic ...] [--expected N] [--request ID] [--pid N] [--job ID] [--out PATH] [--idempotent]')
    const req={type:'claim',taskKey}
    for(let i=0;i<opts.length;) {
      const k=opts[i]
      if(k==='--idempotent') { req.idempotent=true; i++; continue }
      if(opts[i+1]===undefined) throw Error('claim missing value for '+k)
      const v=opts[i+1]; i+=2
      if(k==='--topic') req.topic=v
      else if(k==='--scope') req.scope=v
      else if(k==='--expected') req.expectedVersion=Number(v)
      else if(k==='--request') req.requestId=v
      else if(k==='--pid') req.pid=Number(v)
      else if(k==='--job') req.jobId=v
      else if(k==='--out') req.outPath=v
      else throw Error('Unknown claim flag '+k)
    }
    return request(req,env)
  }
  if (type==='inspect') {
    const [target,...opts]=rest
    const req={type:'inspect',...parseIdOrTask(target)}
    for(let i=0;i<opts.length;i+=2) {
      if(opts[i]!=='--request'||opts[i+1]===undefined) throw Error('inspect CLAIM [--request ID]')
      req.requestId=opts[i+1]
    }
    return request(req,env)
  }
  if (type==='reconcile') {
    const [target,...opts]=rest
    const req={type:'reconcile',...parseIdOrTask(target)}
    for(let i=0;i<opts.length;) {
      const k=opts[i]
      if(k==='--session-exited') { req.sessionExited=true; i++; continue }
      if(k==='--output-committed') { req.outputCommitted=true; i++; continue }
      if(k==='--partial-output') { req.partialOutput=true; i++; continue }
      if(k==='--cleaned') { req.cleaned=true; i++; continue }
      if(k==='--takeover') { req.takeover=true; i++; continue }
      if(opts[i+1]===undefined) throw Error('reconcile missing value for '+k)
      const v=opts[i+1]; i+=2
      if(k==='--job-state') req.jobState=v
      else if(k==='--epoch') req.epoch=Number(v)
      else if(k==='--attempt') req.attemptId=v
      else if(k==='--pid') req.pid=Number(v)
      else if(k==='--summary') req.summary=v
      else throw Error('Unknown reconcile flag '+k)
    }
    return request(req,env)
  }
  if (type==='complete') {
    const [target,...opts]=rest
    const req={type:'completeClaim',...parseIdOrTask(target)}
    for(let i=0;i<opts.length;i+=2) {
      if(opts[i+1]===undefined) throw Error('complete missing value for '+opts[i])
      if(opts[i]==='--epoch') req.epoch=Number(opts[i+1])
      else if(opts[i]==='--attempt') req.attemptId=opts[i+1]
      else if(opts[i]==='--summary') req.summary=opts[i+1]
      else throw Error('Unknown complete flag '+opts[i])
    }
    return request(req,env)
  }
  if (type==='new') {
    const [cli,...opts]=rest
    const req={type,cli}
    for(let i=0;i<opts.length;i+=2) {
      if(!['--name','--icon','--model','--prompt'].includes(opts[i])||opts[i+1]===undefined)throw Error('new CLI [--name ...] [--icon ...] [--model ...] [--prompt ...]')
      req[opts[i].slice(2)]=opts[i+1]
    }
    return request(req,env)
  }
  if (type==='close' && rest.includes('--all')) {
    if (rest.length !== 1) throw Error('close --all takes no extra arguments')
    return request({type:'close',all:true},env)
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
  throw Error('Expected members, history, icons, say, confirm-turn, claims, claim, inspect, reconcile, complete, new, edit or close')
}
if(require.main===module) run(process.argv.slice(2)).then(result=>console.log(JSON.stringify(result))).catch(error=>{
  console.error('ekko:',error.message)
  process.exitCode=1
})
module.exports={run,request,parseSay}
