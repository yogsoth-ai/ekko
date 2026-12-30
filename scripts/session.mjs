import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

// Only these fixed commands reach the shell. Prompts travel as UTF-8 JSON.
const commands = {
  codex: 'codex app-server --stdio',
  claude: 'claude -p --input-format stream-json --output-format stream-json --verbose --no-session-persistence --tools "" --strict-mcp-config --disable-slash-commands',
  pi: 'pi --mode rpc --no-session --no-tools --no-extensions --no-mcp --no-skills --no-context-files --no-prompt-templates --offline'
}

async function open(child, provider) {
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
    await rpc('initialize', { clientInfo: { name: 'ekko', version: '0.1.0' } })
    send({ method: 'initialized' })
    const { thread } = await rpc('thread/start', { ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never' })
    return async text => {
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
  }

  if (provider === 'claude') {
    send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } })
    const init = await until(e => e.type === 'control_response' ? e.response : undefined)
    if (init.subtype !== 'success') throw Error(init.error)
    return text => {
      send({ type: 'user', message: { role: 'user', content: text } })
      return until(e => {
        if (e.type !== 'result') return
        if (e.is_error || e.subtype !== 'success') throw Error(e.result || e.errors?.join('\n') || e.subtype)
        return e.result ?? ''
      })
    }
  }

  send({ type: 'get_state' })
  await until(e => {
    if (e.command !== 'get_state') return
    if (!e.success || !e.data.sessionId) throw Error(e.error || 'Missing Pi session ID')
    return e.data.sessionId
  })
  return text => {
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
}

async function request(pipe, payload) {
  // Windows named pipes cannot half-close. Keep the pipe open for the reply.
  const socket = connect(pipe, () => socket.write(JSON.stringify(payload) + '\n'))
  await readReply(socket)
}

async function readReply(socket) {
  socket.setEncoding('utf8')
  let body = ''
  for await (const chunk of socket) body += chunk
  if (!body) throw Error('Session disconnected before replying')
  const { reply, error } = JSON.parse(body)
  if (error) throw Error(error)
  print(reply)
}

// PowerShell 5 decodes native stdout using the console code page, which may be GBK.
function print(text) {
  console.log(Buffer.from(text).toString('base64'))
}

async function listen(pipe, provider, name) {
  let pending = Promise.resolve()
  const server = createServer(socket => {
    const incoming = createInterface({ input: socket })
    incoming.on('error', () => socket.destroy())
    incoming.once('line', async body => {
      try {
        const { stop, text } = JSON.parse(body)
        if (stop) {
          await shutdown()
          return socket.end(JSON.stringify({ reply: 'Stopped ' + name }))
        }
        if (typeof text !== 'string' || !text.trim()) throw Error('Empty message')
        // Only turns queue behind one another. Stop must work during a stalled turn.
        const turn = pending.then(async () => {
          const ask = await ready
          if (!server.listening) throw Error('Session closed')
          return ask(text)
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
  await once(server.listen(pipe), 'listening')
  for (const key of ['CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'CODEX_TOOL_CALL_ID']) delete process.env[key]
  const child = spawn(commands[provider], { shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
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
    open(child, provider),
    delay(30000, null, { ref: false }).then(() => { throw Error(provider + ' startup timed out') })
  ])
  try {
    await ready
  } catch (err) {
    await shutdown()
    throw err
  }
}

async function startHost(provider, name) {
  // A detached Node child can keep the caller's redirected stdout open on Windows.
  const receipt = '\\\\.\\pipe\\ekko-start-' + randomUUID()
  const server = createServer()
  await once(server.listen(receipt), 'listening')
  try {
    const encoded = Buffer.from(name).toString('base64url')
    const args = '"' + import.meta.filename + '" ' + provider + ' ' + encoded + ' ' + receipt
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Start-Process -WindowStyle Hidden -FilePath $env:EKKO_NODE -ArgumentList $env:EKKO_START -ErrorAction Stop'
    ], { windowsHide: true, env: { ...process.env, EKKO_NODE: process.execPath, EKKO_START: args } })
    const [socket] = await once(server, 'connection', { signal: AbortSignal.timeout(40000) })
    await readReply(socket)
  } finally {
    server.close()
  }
}

function report(result) {
  const socket = connect(receipt, () => socket.end(JSON.stringify(result)))
  socket.on('error', () => process.exit(1))
}

const [, , provider, encoded, receipt] = process.argv
const args = receipt ? ['-Start', Buffer.from(encoded, 'base64url').toString()] : JSON.parse(readFileSync(0, 'utf8'))
const start = args[0]?.toLowerCase() === '-start'
const stop = args[0]?.toLowerCase() === '-stop'
const [name, text] = start || stop ? args.slice(1) : args
try {
  if (!Object.hasOwn(commands, provider) || args.length !== 2 || !name.trim() || (!start && !stop && !text.trim())) {
    throw Error('Usage: ' + provider + '.ps1 -Start NAME  |  NAME MESSAGE  |  -Stop NAME')
  }
  const key = JSON.stringify([homedir(), import.meta.dirname, provider, name])
  const pipe = '\\\\.\\pipe\\ekko-' + createHash('sha256').update(key).digest('hex')
  if (receipt) {
    await listen(pipe, provider, name)
    report({ reply: 'Ready ' + provider + ' ' + name })
  } else if (start) await startHost(provider, name)
  else await request(pipe, { stop, text })
} catch (err) {
  const reason = { ENOENT: 'Not running', ECONNREFUSED: 'Not running', EADDRINUSE: 'Already running' }[err.code]
  const error = reason ? reason + ': ' + provider + ' ' + name : err.message
  if (receipt) report({ error })
  else print(error)
  process.exitCode = 1
}
