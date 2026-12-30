import { connect } from 'node:net'
import { pipeFor, requests } from './pipe.mjs'

export function attach(bridge, sessionId, ask, onClose) {
  const control = connect(bridge)
  let pending = Promise.resolve()
  const clients = new Set()
  const messages = requests(async ({ text }, client) => {
    if (typeof text !== 'string' || !text.trim()) throw Error('Empty message')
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
  messages.listen(pipeFor(sessionId), () => control.write(JSON.stringify({ sessionId }) + '\n'))
  return control
}
