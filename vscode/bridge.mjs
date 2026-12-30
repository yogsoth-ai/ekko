import { connect } from 'node:net'
import { pipeFor, requests, uuid } from './pipe.mjs'

export function attach(env, sessionId, ask, onClose) {
  const address = pipeFor(env.EKKO_WORKSPACE_ID, sessionId)
  const control = connect(env.EKKO_BRIDGE)
  let pending = Promise.resolve()
  const clients = new Set()
  const messages = requests(async ({ text, id, from, to }, client) => {
    if (typeof text !== 'string' || !text.trim()) throw Error('Empty message')
    const observed = uuid.test(id) && uuid.test(from) && Array.isArray(to) && to.includes(sessionId)
    if (observed) control.write(JSON.stringify({ id, from, to, text }) + '\n')
    clients.add(client)
    try {
      const turn = pending.then(() => {
        if (!messages.listening || client.destroyed) throw Error('Session closed')
        return ask(text)
      })
      pending = turn.catch(() => {})
      const reply = await turn
      if (!reply?.trim()) throw Error('Agent returned no text')
      client.end(JSON.stringify({ reply }))
      if (observed) control.write(JSON.stringify({ id, from, reply }) + '\n')
    } finally {
      clients.delete(client)
    }
  })
  control.on('error', () => control.destroy())
  control.once('close', () => {
    messages.close()
    for (const client of clients) client.end(JSON.stringify({ error: 'Session closed' }))
    onClose?.()
  })
  messages.on('error', err => {
    const error = err.code === 'EADDRINUSE' ? 'Session ID already in use' : err.message
    control.end(JSON.stringify({ error }) + '\n')
  })
  messages.listen(address, () => control.write(JSON.stringify({ sessionId }) + '\n'))
  return control
}
