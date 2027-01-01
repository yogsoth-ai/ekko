import { connect } from 'node:net'
import { pipeFor, requests, uuid } from './pipe.mjs'

function header(from) {
  if (from === 'user') return '[FROM=human | USERNAME=user | VIA=Ekko] '
  if (uuid.test(from)) return '[FROM=agent | UUID=' + from + ' | VIA=Ekko] '
  return '[FROM=cli | VIA=Ekko] '
}

export function sessionServer(sessionId, ask, observe) {
  let pending = Promise.resolve()
  const clients = new Set()
  const messages = requests(async ({ text, id, from, to, broadcast }, client) => {
    if (typeof text !== 'string' || !text.trim()) throw Error('Empty message')
    const posted = uuid.test(id) && (from === 'user' || uuid.test(from)) && Array.isArray(to) && to.includes(sessionId)
    if (posted) observe({ id, from, to, text, broadcast })
    clients.add(client)
    try {
      const turn = pending.then(() => {
        if (!messages.listening || client.destroyed) throw Error('Session closed')
        return ask(header(posted ? from : undefined) + text)
      })
      pending = turn.catch(() => {})
      const reply = await turn
      if (!reply?.trim()) throw Error('Agent returned no text')
      if (posted) observe({ id, from, reply })
      client.end(JSON.stringify({ reply }))
    } catch (err) {
      if (posted) observe({ id, from, failed: true, reply: err.message })
      throw err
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
  const messages = sessionServer(sessionId, ask, event => {
    if (!control.destroyed) control.write(JSON.stringify(event) + '\n')
  })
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
