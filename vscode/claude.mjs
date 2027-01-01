import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { listenLocal, ownerPipe, pipeFor, request, requests, uuid } from './pipe.mjs'
import { attach } from './bridge.mjs'

const event = JSON.parse(readFileSync(0, 'utf8'))
const bridge = process.env.EKKO_BRIDGE
const id = bridge ? process.env.EKKO_SESSION_ID : event.session_id
const hooks = bridge ? bridge + '-hooks' : pipeFor(id, id, 'claude')

function hook(event) {
  if (event.session_id !== id || event.agent_id) return
  if (event.hook_event_name === 'SessionStart') {
    return listen(event.cwd || process.cwd())
  }
  const socket = connect(hooks)
  socket.on('error', () => socket.destroy())
  socket.end(JSON.stringify({
    event: event.hook_event_name, promptId: event.prompt_id,
    prompt: /^\[FROM=(?:human|agent|cli)\b[^\]\r\n]* \| VIA=Ekko\] /.test(event.prompt) ? event.prompt : undefined,
    reply: event.last_assistant_message,
    error: event.hook_event_name === 'StopFailure'
      ? event.last_assistant_message || event.error_details || event.error
      : event.error
  }) + '\n')
}

async function listen(cwd) {
  const { CLAUDE_CODE_MESSAGING_SOCKET: inbox, CLAUDE_CODE_MESSAGING_TOKEN: token } = process.env
  if (!inbox || !token) throw Error('Claude Code messaging is unavailable')
  let pending, busy = false
  function finish(error, reply) {
    if (!pending) return
    clearTimeout(pending.timer)
    if (error) pending.reject(Error(error))
    else pending.resolve(reply)
    pending = undefined
  }
  const events = requests(async (data, socket) => {
    // A native SessionStart hook stays with Claude even when Ekko detaches.
    // Its inbox credentials never leave the hook process.
    if (!bridge && data.info) {
      socket.end(JSON.stringify({ reply: { id, cwd, scope: process.env.EKKO_WORKSPACE_ID } }))
      return
    }
    if (!bridge && typeof data.text === 'string') {
      if (!uuid.test(data.scope) || await request(ownerPipe(id), { scope: true }) !== data.scope) {
        throw Error('Claude is not attached to this workspace')
      }
      socket.end(JSON.stringify({ reply: await ask(data.text) }))
      return
    }
    if (data.event === 'SessionEnd') {
      finish('Claude session ended')
      events.close()
      return
    }
    if (data.event === 'UserPromptSubmit') {
      busy = true
      if (pending && data.prompt === pending.text && data.promptId) {
        clearTimeout(pending.timer)
        pending.promptId = data.promptId
      }
      return
    }
    busy = false
    if (!pending?.promptId || pending.promptId !== data.promptId) return
    finish(data.event === 'Stop' ? null : data.error || data.event, data.reply)
  })

  function ask(text) {
    return new Promise((resolve, reject) => {
      if (busy) return reject(Error('Claude is busy. Try again after this turn.'))
      const message = { content: text }
      const timer = setTimeout(() => finish('Claude did not accept the message. Check its inbound controls.'), 30000)
      pending = { text: message.content, resolve, reject, timer }
      const socket = connect(inbox, () => {
        const auth = JSON.stringify({ type: 'auth', token })
        socket.end(auth + '\n' + JSON.stringify({ type: 'user', message }) + '\n')
      })
      socket.on('error', err => finish(err.message))
    })
  }
  try {
    await listenLocal(events, hooks)
  } catch (err) {
    // SessionStart can run again after compaction with the same UUID.
    if (err.code === 'EADDRINUSE') return
    throw err
  }
  if (bridge) attach(process.env, id, ask, () => events.close())
}

await hook(event)
