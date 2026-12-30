'use strict'

const {randomBytes, createHash} = require('node:crypto')
const path = require('node:path')
const {History} = require('./history')
const {Claims} = require('./claims')
const {routePost, SoftQueue, normalizeInput} = require('./routing')
const {mentions} = require('./media/mentions')
const {icons,launch} = require('./launch')
const {exportChannelToFile} = require('./exporter')
const owner = {id:'human', name:'Pthahnix', icon:''}
const protectedStates = new Set(['manual', 'input_guard', 'protected'])
const closingStates = new Set(['closing', 'close_failed'])
const source = sender => (sender.id===owner.id ? 'USER ' : 'PEER ') + sender.name
const identity = token => createHash('sha256').update(token).digest('hex')

class Room {
  constructor(root, start, changed = ()=>{}) {
    this.root = root
    this.start = start
    this.changed = changed
    this.agents = new Map()
    this.history = new History(root)
    this.claims = new Claims(this.history.db)
    this.softQueue = new SoftQueue()
    this.inFlight = new Map()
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
    return {id,name,icon,cli,model,effort,fullAccess,state:a.peer?.session?.closeFailed ? 'close_failed' : a.peer?.driver.state || 'starting',
      detail:a.peer?.session?.closeFailed ? '4 秒内未确认退出，请重试或强制结束' : a.peer?.detail}
  }
  members() {
    return Array.from(this.agents.values(), a=>this.describe(a))
  }
  state() {
    return {type:'state',project:path.basename(this.root),user:owner.name,
      agents:this.members(),icons,messages:this.history.page(),claims:this.claims.list()}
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
    const onChanged = ()=>{
      if (!this.closed && a.peer?.driver) {
        const driver = a.peer.driver
        for (const [key, item] of this.inFlight) {
          if (item.target !== id || item.status === 'queued') continue
          if (driver.state === 'closing' || driver.state === 'manual' || driver.state === 'input_guard' ||
              (item.status === 'working' && driver.state !== 'busy') ||
              (driver.state === 'blocked' && !driver.pending)) this.inFlight.delete(key)
        }
        this.softQueue.sync(id, driver)
      }
      this.changed()
    }
    const remove = ()=>{
      for (const [key, item] of this.inFlight) if (item.target === id) this.inFlight.delete(key)
      this.softQueue.failAll(id, '会话已退出')
      if (!this.closed) this.claims.markOwnerOffline(id, 'session_closed')
      if(this.agents.delete(id)) this.changed()
    }
    try {
      a.peer = this.start(a,{EKKO_SESSION:token,EKKO_ROOT:this.root},onChanged,remove)
    } catch (error) {
      remove()
      throw error
    }
    this.changed()
    return this.describe(a)
  }
  say(sender, body, options = {}) {
    if (typeof body!=='string'||!body.trim()||body.length>64000||/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]|\r(?!\n)/.test(body)) throw Error('消息为空、过长或含控制字符')
    const direct = !mentions(body).next().done
    const kind = options.kind || (options.all ? 'all' : direct ? 'chat' : 'question')
    if (direct && ['note','notice','progress'].includes(kind)) throw Error('仅记录不能点名，请用反引号包住名字')
    const topic = options.topic ? String(options.topic).trim() : ''
    const version = options.version ? String(options.version).trim() : ''
    const requestId = options.requestId ? String(options.requestId).trim() : ''
    if (requestId) {
      const prior = this.history.findByRequest(sender.id, requestId)
      if (prior) {
        const expectedVis = options.visibility === 'public' ? 'public' : (prior.visibility || 'targeted')
        if (prior.body !== body || prior.topic !== topic || prior.kind !== kind || prior.version !== version ||
            (options.visibility && prior.visibility !== expectedVis)) {
          throw Error('requestId conflict: payload mismatch')
        }
        return {id:prior.id,targets:[],replayed:true,reference:prior.ref_message ?? null}
      }
    }
    // A persisted "working" receipt outlives the turn. Only a live public
    // delivery can suppress a new request. Keep literal spacing for code.
    const key = !direct && !options.all && !options.urgent && options.visibility !== 'targeted' &&
      (kind === 'question' || kind === 'lookup')
      ? JSON.stringify([topic, version, version && !body.includes('\n') && !body.includes('`') ? normalizeInput(body) : body])
      : null
    const reusable = this.inFlight.get(key)
    const decision = routePost(
      {
        sender,
        body,
        kind,
        topic,
        visibility: options.visibility,
        version,
        urgent: Boolean(options.urgent),
        soft: Boolean(options.soft),
        all: Boolean(options.all),
        queueBusy: options.queueBusy,
        reusable,
      },
      this.members(),
      this.claims.list(),
      {coordinatorId: options.coordinatorId || this.members().find(a=>a.name==='primary-iris')?.id}
    )
    const id = this.history.append(sender, body, decision.targets, {
      visibility: decision.visibility,
      topic,
      kind,
      requestId,
      version,
      refMessage: decision.reference,
    })
    for (const target of decision.targets) {
      if(target.id===owner.id) continue
      if (key) this.inFlight.set(key, {id, target:target.id, status:'pending'})
      const notify = (status,reason)=>{
        if (this.closed) return
        const item = this.inFlight.get(key)
        if (item?.id === id) {
          if (status === 'failed' || status === 'unconfirmed') this.inFlight.delete(key)
          else item.status = status
        }
        try { this.history.update(id,target.id,status,reason) }
        catch (error) { console.warn('Ekko receipt:',id,target.name,error.message) }
        this.changed()
      }
      try {
        const tier = target.wakeTier || decision.wakeTier
        this.softQueue.deliver(target.id, this.member(target.id).peer.driver, source(sender), body, notify, tier)
      }
      catch (error) { notify('failed',error.message) }
    }
    this.changed()
    return {id,targets:decision.targets.map(t=>t.name),reason:decision.reason,wakeTier:decision.wakeTier,reference:decision.reference}
  }
  dispatch(actor, req) {
    if (this.closed) throw Error('项目已关闭')
    const human = actor===owner.id
    const sender = human ? owner : this.member(actor)
    switch (req?.type) {
      case 'members': return {members:this.members()}
      case 'confirm-turn': {
        if (human || req.id!==undefined) throw Error('仅限当前会话确认真人发言')
        return {confirmed:sender.peer.driver.confirmHumanTurn()}
      }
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
      case 'say': return this.say(sender,req.body,req)
      case 'claims': return {claims:this.claims.list(req.filter||{})}
      case 'claim': {
        const claim = this.claims.claim(sender, req.taskKey, req)
        this.changed()
        return {claim}
      }
      case 'inspect': {
        const claim = this.claims.acquireInspect(sender, req.claimId ?? req.taskKey, req)
        this.changed()
        return {claim}
      }
      case 'reconcile': {
        const result = this.claims.reconcile(sender, req.claimId ?? req.taskKey, req)
        this.changed()
        return result
      }
      case 'completeClaim': {
        const claim = this.claims.complete(sender, req.claimId ?? req.taskKey, req)
        this.changed()
        return {claim}
      }
      case 'retryClose': case 'forceClose': {
        if (!human) throw Error('仅限项目用户')
        const session=this.agents.get(req.id)?.peer?.session
        if (!session?.closeFailed) throw Error('会话未处于关闭失败状态')
        session.retryClose(req.type==='forceClose')
        return {ok:true}
      }
      case 'export': {
        if (!human) throw Error('仅限项目用户')
        const result = exportChannelToFile({history: this.history, root: this.root}, req.outPath || '', {
          fromId: req.fromId,
          toId: req.toId,
          foldNoise: req.foldNoise,
          minFoldRun: req.minFoldRun,
          exportedAt: req.exportedAt,
        })
        if (!result.outPath) return result
        const { outPath, bytes, stats } = result
        return { outPath, bytes, stats }
      }
      case 'closeAll': return this.closeAll(actor)
      case 'close':
        if (req.all) return this.closeAll(actor)
        break
      case 'edit': case 'term': case 'release': break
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
      this.closeOne(a, {allowProtected: human})
    } else {
      if(!human) throw Error('仅限项目用户')
      if(req.type==='release') a.peer.driver.release()
      else a.peer.show()
    }
    return {ok:true}
  }
  isProtected(a) {
    const driver = a?.peer?.driver
    if (!driver) return false
    return protectedStates.has(driver.state) || Boolean(driver.manual || driver.guarded || driver.hasDraft)
  }
  closeOne(a, {allowProtected = false} = {}) {
    if (!allowProtected && a.peer.driver.state==='input_guard') throw Error('终端处于输入保护中')
    if (!allowProtected && this.isProtected(a)) throw Error('用户正在接管此终端')
    for (const [key, item] of this.inFlight) if (item.target === a.id) this.inFlight.delete(key)
    this.softQueue.failAll(a.id, '会话已退出')
    this.claims.markOwnerOffline(a.id, 'session_closing')
    a.peer.close()
  }
  closeAll(actor) {
    const snapshot = [...this.agents.values()]
    const ordered = snapshot.filter(a => a.id !== actor).concat(snapshot.filter(a => a.id === actor))
    const closed = []
    const skipped = []
    const failed = []
    for (const a of ordered) {
      const state = a.peer?.driver?.state || 'starting'
      if (closingStates.has(state)) {
        skipped.push({id: a.id, name: a.name, state, reason: '会话已在关闭中'})
        continue
      }
      if (this.isProtected(a)) {
        skipped.push({id: a.id, name: a.name, state, reason: '手动接管或输入保护中，已跳过'})
        continue
      }
      try {
        this.closeOne(a, {allowProtected: false})
        closed.push({id: a.id, name: a.name})
      } catch (error) {
        failed.push({id: a.id, name: a.name, reason: error.message})
      }
    }
    this.changed()
    return {ok: true, closed, skipped, failed}
  }
  dispose() {
    if (this.closed) return
    this.softQueue.clear()
    for (const a of [...this.agents.values()]) a.peer.dispose()
    this.agents.clear()
    this.closed=true
    this.history.close()
  }
}
module.exports={Room}
