'use strict'

module.exports = function codex(io) {
  const initialized = io.nextId(), thread = io.nextId()
  let pending = initialized
  const early = new Map()
  function rpc(id,method,params) {
    io.write({jsonrpc:'2.0',id,method,params})
  }
  let requested = false, interruptId, working = false
  function interrupt() {
    requested = true
    if (!working || interruptId) return
    interruptId = io.nextId()
    rpc(interruptId,'turn/interrupt',{threadId:io.sessionId,turnId:io.active.turnId})
  }
  function finish(status) {
    early.clear()
    working = requested = false
    interruptId = undefined
    io.finish(status)
  }
  function advance(event) {
    if (event.method === 'turn/completed') {
      const status = event.params.turn.status
      if (!['completed','interrupted','failed'].includes(status)) return io.stop()
      return finish(status)
    }
    if (!working) {
      working = true
      io.receipt('working')
      if (requested) interrupt()
    }
  }
  function receive(frame) {
    const {method,id,result,error,params} = frame
    if (pending) {
      if (method || id !== pending) return
      if (error) return io.stop()
      if (pending === thread) {
        pending = undefined
        return io.ready(result?.thread?.id)
      }
      if (typeof result?.userAgent !== 'string') return io.stop()
      pending = thread
      rpc(undefined,'initialized',{})
      return rpc(thread,'thread/start',{cwd:io.options.cwd})
    }
    const active = io.active
    if (!active) return
    if (!method) {
      if (id === interruptId && interruptId && error) return io.stop()
      if (id !== active.requestId || active.turnId) return
      if (error) return finish('failed')
      const turnId = result?.turn?.id
      if (typeof turnId !== 'string' || !turnId.trim()) return io.stop()
      active.turnId = turnId
      const event = early.get(turnId)
      early.clear()
      io.receipt('submitted')
      if (event) advance(event)
      return
    }
    if (method !== 'turn/started' && method !== 'turn/completed') return
    const turnId = params?.turn?.id
    if (params?.threadId !== io.sessionId || typeof turnId !== 'string') return
    if (active.turnId === turnId) return advance(frame)
    // A completion overtakes a start even when both precede the RPC reply.
    if (!active.turnId && early.get(turnId)?.method !== 'turn/completed') early.set(turnId,frame)
  }
  return {
    protocol:'app-server',args:['app-server','--stdio'],
    start:()=>rpc(initialized,'initialize',{clientInfo:{name:'ekko',version:'1.0'}}),
    receive,interrupt
  }
}
