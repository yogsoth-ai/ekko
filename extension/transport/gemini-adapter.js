'use strict'

module.exports = function gemini(io) {
  const init = io.nextId()
  let pending = init, working = false, warning = '', hooksDisabled = false
  function rpc(method,params) {
    io.write({jsonrpc:'2.0',id:pending,method,params})
  }
  function receive({jsonrpc,id,method,params,result,error}) {
    if (jsonrpc !== '2.0') return io.stop()
    if (method) {
      if (method === 'session/update' && io.active && params?.sessionId === io.sessionId &&
          ['agent_message_chunk','agent_thought_chunk','tool_call'].includes(params.update?.sessionUpdate) && !working) {
        working = true
        io.receipt('working')
      }
      return
    }
    if (pending) {
      if (id !== pending) return
      if (error) return io.stop()
      if (pending === init) {
        if (result?.protocolVersion !== 1) return io.stop()
        pending = io.nextId()
        return rpc('session/new',{cwd:io.options.cwd,mcpServers:[]})
      }
      pending = undefined
      return io.ready(result?.sessionId)
    }
    if (!io.active || id !== io.active.requestId) return
    working = false
    if (!error && !result?.stopReason) return io.stop()
    io.finish(!error && result.stopReason === 'end_turn' ? 'completed' : 'failed')
  }
  return {
    protocol:'acp',args:['--acp'],receive,
    start:()=>rpc('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'ekko',version:'1.0'}}),
    stderr(chunk) {
      const text = warning + chunk
      if (/project hooks disabled/i.test(text)) hooksDisabled = true
      warning = text.slice(-24)
    },
    get hooksDisabled() { return hooksDisabled }
  }
}
