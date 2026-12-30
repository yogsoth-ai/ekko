import { connect } from 'node:net'
import { pipeFor, requests, uuid } from './pipe.mjs'

function header(user, agent, senderSessionId) {
  if (user !== undefined) return '[FROM=human | USERNAME=' + user + ' | VIA=Ekko] '
  if (!agent) return '[FROM=cli | VIA=Ekko] '
  if (!uuid.test(senderSessionId)) return '[FROM=agent | VIA=Ekko] '
  return '[FROM=agent | UUID=' + senderSessionId + ' | VIA=Ekko] '
}

export function sessionServer(sessionId, ask, observe) {
  let pending = Promise.resolve()
  const clients = new Set()
  const messages = requests(async ({ text, user, id, from, senderSessionId, to }, client) => {
    if (typeof text !== 'string' || !text.trim()) throw Error('Empty message')
    const observed = uuid.test(id) && uuid.test(from) && Array.isArray(to) && to.includes(sessionId)
    if (observed) observe({ id, from, to, text })
    clients.add(client)
    try {
      const turn = pending.then(() => {
        if (!messages.listening || client.destroyed) throw Error('Session closed')
        return ask(header(user, observed, senderSessionId) + text)
      })
      pending = turn.catch(() => {})
      const reply = await turn
      if (!reply?.trim()) throw Error('Agent returned no text')
      client.end(JSON.stringify({ reply }))
      if (observed) observe({ id, from, reply })
    } finally {
      clients.delete(client)
    }
  })
  messages.shutdown = () => {
    messages.close()
    for (const client of clients) client.end(JSON.stringify({ error: 'Session closed' }))
  }
  return messages
}

export function attach(env, sessionId, ask, onClose) {
  const address = pipeFor(env.EKKO_WORKSPACE_ID, sessionId)
  const control = connect(env.EKKO_BRIDGE)
  const messages = sessionServer(sessionId, ask, event => control.write(JSON.stringify(event) + '\n'))
  control.on('error', () => control.destroy())
  control.once('close', () => {
    messages.shutdown()
    onClose?.()
  })
  messages.on('error', err => {
    const error = err.code === 'EADDRINUSE' ? 'Session ID already in use' : err.message
    control.end(JSON.stringify({ error }) + '\n')
  })
  messages.listen(address, () => control.write(JSON.stringify({ sessionId }) + '\n'))
  return control
}
