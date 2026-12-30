import { readFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { attach } from './bridge.mjs'

const { EKKO_BRIDGE: bridge, EKKO_SESSION_ID: id } = process.env
const hooks = bridge + '-hooks'

function hook(event) {
  if (event.session_id !== id || event.agent_id) return
  if (event.hook_event_name === 'SessionStart') {
    return listen()
  }
  const socket = connect(hooks)
  socket.on('error', () => socket.destroy())
  socket.end(JSON.stringify({
    event: event.hook_event_name, promptId: event.prompt_id,
    prompt: /^(?:\[Ekko\]|\[FROM=human \| USERNAME=[^\]]+ \| VIA=Ekko\]) /.test(event.prompt) ? event.prompt : undefined,
    reply: event.last_assistant_message, error: event.error
  }) + '\n')
}

function listen() {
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
  const events = createServer(socket => {
    socket.on('error', () => socket.destroy())
    const lines = createInterface({ input: socket })
    lines.on('error', () => socket.destroy())
    lines.once('line', line => {
      let data
      try { data = JSON.parse(line) } catch { return }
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
  events.listen(hooks, () => attach(process.env, id, ask, () => events.close(), '[Ekko] '))
}

hook(JSON.parse(readFileSync(0, 'utf8')))
