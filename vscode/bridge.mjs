import { connect } from 'node:net'
import { pipeFor, requests, uuid } from './pipe.mjs'

export function sessionServer(sessionId, ask, observe, prefix = '') {
  let pending = Promise.resolve()
  const clients = new Set()
  const messages = requests(async ({ text, user, id, from, to }, client) => {
    if (typeof text !== 'string' || !text.trim()) throw Error('Empty message')
    const observed = uuid.test(id) && uuid.test(from) && Array.isArray(to) && to.includes(sessionId)
    if (observed) observe({ id, from, to, text })
    clients.add(client)
    try {
      const turn = pending.then(() => {
        if (!messages.listening || client.destroyed) throw Error('Session closed')
        if (user === undefined) return ask(prefix + text)
        const header = user === 'user' ? '[Ekko user] ' : '[Ekko user | ' + user + '] '
        return ask(header + text)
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

export function attach(env, sessionId, ask, onClose, prefix) {
  const address = pipeFor(env.EKKO_WORKSPACE_ID, sessionId)
  const control = connect(env.EKKO_BRIDGE)
  const messages = sessionServer(sessionId, ask, event => control.write(JSON.stringify(event) + '\n'), prefix)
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
