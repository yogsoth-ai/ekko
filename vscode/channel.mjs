import { uuid } from './pipe.mjs'

const labels = { codex: 'Codex', cc: 'Claude', pi: 'Pi' }

function name(row) {
  // Codex IDs started together often share the same timestamp prefix.
  return labels[row.provider] + ' · ' + row.sessionId.slice(-8)
}

export function channel(publish) {
  const messages = new Map()
  return (rows, receiver, event) => {
    if (receiver) {
      if (!uuid.test(event?.id)) return
      const reply = typeof event.reply === 'string'
      const id = reply ? event.id + '/' + receiver.sessionId : event.id
      if (messages.has(id)) return
      let author, to, body
      if (reply) {
        const sent = messages.get(event.id)
        author = name(receiver)
        if (!sent?.to.includes(author)) return
        to = [sent.author]
        body = event.reply
      } else {
        const sender = rows.find(row => row.terminalId === event.from)
        if (!sender || !Array.isArray(event.to) || !event.to.includes(receiver.sessionId)) return
        author = name(sender)
        to = event.to.map(id => rows.find(row => row.sessionId === id)).filter(Boolean).map(name)
        body = event.text
      }
      if (typeof body !== 'string' || !body.trim()) return
      messages.set(id, { id, stamp: Date.now(), author, to, body })
      if (messages.size > 200) messages.delete(messages.keys().next().value)
    }
    const agents = rows.map(row => ({ id: row.sessionId, name: name(row) }))
    publish({ agents, messages: [...messages.values()] })
  }
}
