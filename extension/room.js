'use strict'

const {randomBytes, createHash} = require('node:crypto')
const path = require('node:path')
const {History, recipients} = require('./history')
const {icons,launch} = require('./launch')
const owner = {id:'human', name:'Pthahnix', icon:''}
const source = sender => (sender.id===owner.id ? 'USER ' : 'PEER ') + sender.name
const identity = token => createHash('sha256').update(token).digest('hex')

class Room {
  constructor(root, start, changed = ()=>{}) {
    this.root = root
    this.start = start
    this.changed = changed
    this.agents = new Map()
    this.history = new History(root)
  }
  authenticate(token) {
    if (typeof token !== 'string') throw Error('会话已失效')
    return this.member(identity(token)).id
  }
  member(id) {
    const a = this.agents.get(id)
    if (!a || a.peer?.driver.state==='closing') throw Error('会话已退出或不在当前项目')
    return a
  }
  describe(a) {
    const {id,name,icon,cli,model,effort,fullAccess} = a
    return {id,name,icon,cli,model,effort,fullAccess,state:a.peer?.driver.state || 'starting',detail:a.peer?.detail}
  }
  members() {
    return Array.from(this.agents.values(), a=>this.describe(a))
  }
  state() {
    return {type:'state',project:path.basename(this.root),user:owner.name,
      agents:this.members(),icons,messages:this.history.page()}
  }
  profile(id, name, icon) {
    if (typeof name!=='string' || !/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,47}$/u.test(name) || name.endsWith('.'))
      throw Error('名字需以字母、数字、下划线或短横线开头，不能含空格或 @')
    if (name===owner.name || this.members().some(a=>a.name===name && a.id!==id)) throw Error('名字已被占用')
    if (!icons.includes(icon)) throw Error('未知图标')
    return {name,icon}
  }
  spawn(req, sender) {
    const token = randomBytes(32).toString('hex')
    const id = identity(token)
    const {cli} = req
    const options = launch(req,source(sender))
    const defaults = {codex:'terminal',claude:'code',gemini:'beaker'}
    const profile = this.profile(id,req.name || cli+'-'+id.slice(0,6),req.icon || defaults[cli])
    const a = {id,cli,...profile,...options,fullAccess:true}
    this.agents.set(id,a)
    const remove = ()=>{
      if(this.agents.delete(id)) this.changed()
    }
    try {
      a.peer = this.start(a,{EKKO_SESSION:token,EKKO_ROOT:this.root},this.changed,remove)
    } catch (error) {
      remove()
      throw error
    }
    this.changed()
    return this.describe(a)
  }
  say(sender, body) {
    if (typeof body!=='string'||!body.trim()||body.length>64000||/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]|\r(?!\n)/.test(body)) throw Error('消息为空、过长或含控制字符')
    const targets = recipients(body,sender.id,this.members().filter(a=>a.state!=='closing'))
    if (!targets.length) throw Error('当前没有其他在线成员')
    const id = this.history.append(sender,body,targets)
    for (const target of targets) {
      if(target.id===owner.id) continue
      const notify = (status,reason)=>{
        if (this.closed) return
        try { this.history.update(id,target.id,status,reason) }
        catch (error) { console.warn('Ekko receipt:',id,target.name,error.message) }
        this.changed()
      }
      try { this.member(target.id).peer.driver.deliver(source(sender),body,notify) }
      catch (error) { notify('failed',error.message) }
    }
    this.changed()
    return {id,targets:targets.map(t=>t.name)}
  }
  dispatch(actor, req) {
    if (this.closed) throw Error('项目已关闭')
    const human = actor===owner.id
    const sender = human ? owner : this.member(actor)
    switch (req?.type) {
      case 'members': return {members:this.members()}
      case 'icons': return {icons}
      case 'receipts':
      case 'history':
        if (req.before!==undefined && !Number.isSafeInteger(req.before)) throw Error('无效的消息编号')
        if (req.type==='receipts') {
          const { summarize } = require('./receipt-summary')
          return summarize(this.history.page(actor,req.before))
        }
        return {type:'history',messages:this.history.page(actor,req.before)}
      case 'new': return this.spawn(req,sender)
      case 'say': return this.say(sender,req.body)
      case 'edit': case 'term': case 'release': case 'close': break
      default: throw Error('未知操作')
    }
    const a = this.member(req.id)
    if (req.type==='edit') {
      const profile=this.profile(a.id,req.name??a.name,req.icon??a.icon)
      a.peer.rename(profile)
      Object.assign(a,profile)
      this.changed()
      return this.describe(a)
    }
    if (req.type==='close') {
      if (!human && a.peer.driver.state==='manual') throw Error('用户正在接管此终端')
      a.peer.close()
    } else {
      if(!human) throw Error('仅限项目用户')
      if(req.type==='release') a.peer.driver.release()
      else a.peer.show()
    }
    return {ok:true}
  }
  dispose() {
    if (this.closed) return
    for (const a of [...this.agents.values()]) a.peer.dispose()
    this.agents.clear()
    this.closed=true
    this.history.close()
  }
}
module.exports={Room}
