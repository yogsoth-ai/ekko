import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { pipeFor } from '../vscode/pipe.mjs'

// Only fixed commands and a locally generated UUID reach the shell.
const commands = {
  codex: 'codex app-server --stdio',
  cc: 'claude -p --input-format stream-json --output-format stream-json --verbose --no-session-persistence --tools "" --strict-mcp-config --disable-slash-commands',
  pi: 'pi --mode rpc --no-session --no-tools --no-extensions --no-mcp --no-skills --no-context-files --no-prompt-templates --offline'
}

async function open(child, provider, claudeId) {
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
  const send = obj => child.stdin.write(JSON.stringify(obj) + '\n')
  async function until(match) {
    while (true) {
      const { value, done } = await lines.next()
      if (done) throw Error(provider + ' exited before replying')
      const event = JSON.parse(value)
      const result = match(event)
      if (result !== undefined) return result
    }
  }

  if (provider === 'codex') {
    let id = 0
    async function rpc(method, params) {
      send({ id: ++id, method, params })
      return until(e => {
        if (e.id !== id) return
        if (e.error) throw Error(e.error.message)
        return e.result
      })
    }
    await rpc('initialize', { clientInfo: { name: 'ekko', version: '0.2.0' } })
    send({ method: 'initialized' })
    const { thread } = await rpc('thread/start', { ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never' })
    async function ask(text) {
      await rpc('turn/start', { threadId: thread.id, input: [{ type: 'text', text, text_elements: [] }] })
      let reply = ''
      return until(({ method, params }) => {
        if (method === 'item/completed' && params.item.type === 'agentMessage') reply = params.item.text
        if (method === 'turn/completed') {
          if (params.turn.status !== 'completed') throw Error(params.turn.error?.message || params.turn.status)
          return reply
        }
      })
    }
    return { id: thread.id, ask }
  }

  if (provider === 'cc') {
    send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } })
    const init = await until(e => e.type === 'control_response' ? e.response : undefined)
    if (init.subtype !== 'success') throw Error(init.error)
    function ask(text) {
      send({ type: 'user', message: { role: 'user', content: text } })
      return until(e => {
        if (e.type !== 'result') return
        if (e.is_error || e.subtype !== 'success') throw Error(e.result || e.errors?.join('\n') || e.subtype)
        if (e.session_id !== claudeId) throw Error('Claude returned a different session ID')
        return e.result ?? ''
      })
    }
    return { id: claudeId, ask }
  }

  send({ type: 'get_state' })
  const id = await until(e => {
    if (e.command !== 'get_state') return
    if (!e.success || !e.data.sessionId) throw Error(e.error || 'Missing Pi session ID')
    return e.data.sessionId
  })
  function ask(text) {
    send({ type: 'prompt', message: text })
    let reply = '', error
    return until(e => {
      if (e.type === 'response' && !e.success) throw Error(e.error)
      if (e.type === 'response' && e.data?.disposition === 'handled') throw Error('Pi handled the input without a model turn')
      if (e.type === 'message_end' && e.message.role === 'assistant') {
        error = e.message.errorMessage
        reply = e.message.content.filter(c => c.type === 'text').map(c => c.text).join('')
      }
      if (e.type === 'agent_settled') {
        if (error) throw Error(error)
        return reply
      }
    })
  }
  return { id, ask }
}

async function listen(provider) {
  let session
  let pending = Promise.resolve()
  const server = createServer(socket => {
    const incoming = createInterface({ input: socket })
    incoming.on('error', () => socket.destroy())
    incoming.once('line', async body => {
      try {
        const { stop, text } = JSON.parse(body)
        if (stop) {
          await shutdown()
          return socket.end(JSON.stringify({ reply: 'Closed ' + session.id }))
        }
        if (typeof text !== 'string' || !text.trim()) throw Error('Empty message')
        // Only turns queue behind one another. Stop must work during a stalled turn.
        const turn = pending.then(() => {
          if (!server.listening) throw Error('Session closed')
          return session.ask(text)
        })
        pending = turn.catch(() => {})
        const reply = await turn
        if (!reply.trim()) throw Error(provider + ' returned no text')
        socket.end(JSON.stringify({ reply }))
      } catch (err) {
        socket.end(JSON.stringify({ error: err.message }))
      }
    })
  })
  for (const key of ['CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'CODEX_TOOL_CALL_ID']) delete process.env[key]
  // Claude's control handshake omits its ID. Set it before the first model turn.
  const claudeId = provider === 'cc' ? randomUUID() : undefined
  const command = commands[provider] + (claudeId ? ' --session-id ' + claudeId : '')
  const child = spawn(command, { shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  const close = () => { if (server.listening) server.close() }
  const closed = once(child, 'close').then(close)
  child.stdin.on('error', close)
  async function shutdown() {
    close()
    child.stdin.end()
    await Promise.race([closed, delay(3000, null, { ref: false })])
    // Windows CLI shims run under cmd.exe. Limit fallback cleanup to our own child tree.
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      execFileSync(process.env.SystemRoot + '\\System32\\taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
      await closed
    }
  }
  const ready = Promise.race([
    open(child, provider, claudeId),
    delay(30000, null, { ref: false }).then(() => { throw Error(provider + ' startup timed out') })
  ])
  try {
    session = await ready
    await once(server.listen(pipeFor(session.id)), 'listening')
    const startup = report({ reply: session.id }, shutdown)
    server.once('close', () => startup.destroy())
  } catch (err) {
    await shutdown()
    throw err
  }
}

function report(result, cancel) {
  const socket = connect(receipt)
  socket.on('error', () => socket.destroy())
  if (!cancel) return socket.end(JSON.stringify(result))
  // The caller acknowledges only after the entire batch has reached stdout.
  socket.once('close', cancel)
  socket.once('data', ack => {
    if (ack.toString() === '1') socket.off('close', cancel)
  })
  socket.write(JSON.stringify(result) + '\n')
  return socket
}

const { provider, receipt } = JSON.parse(process.env.EKKO_SESSION)
for (const key of ['EKKO_SESSION', 'EKKO_NODE', 'EKKO_START']) delete process.env[key]
try {
  if (!Object.hasOwn(commands, provider)) throw Error('Unknown agent: ' + provider)
  await listen(provider)
} catch (err) {
  const error = err.code === 'EADDRINUSE' ? 'Session ID already in use' : err.message
  report({ error })
  process.exitCode = 1
}
