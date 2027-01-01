import { uuid } from './pipe.mjs'

const labels = { codex: 'Codex', cc: 'Claude', pi: 'Pi' }

// Match the Ekko Live Chat roster. A timestamp-based UUID prefix can be shared by several agents.
export function members(rows) {
  return rows.map(({ provider, sessionId }) => ({
    id: sessionId, name: labels[provider] + ' · ' + sessionId.slice(-8)
  }))
}

// One channel per backend, shared by native and managed sessions. No terminal transcript is imported.
export function channel(list) {
  const messages = new Map()
  function append(message) {
    messages.set(message.id, { stamp: Date.now(), ...message })
    if (messages.size > 200) messages.delete(messages.keys().next().value)
  }

  function observe(receiverId, event) {
    if (!uuid.test(event?.id)) return
    const agents = members(list())
    const name = id => agents.find(agent => agent.id === id)?.name
    const receiver = name(receiverId)
    if (!receiver) return
    const human = event.from === 'user'
    const sender = human ? 'user' : name(event.from)
    if (typeof event.reply === 'string') {
      const id = event.id + '/' + receiverId
      const target = messages.get(event.id)?.author ?? sender
      if (messages.has(id) || !target) return
      append({ id, author: receiver, to: [target], body: event.reply, failed: !!event.failed })
    } else if (sender && !messages.has(event.id) && typeof event.text === 'string' &&
      Array.isArray(event.to) && event.to.includes(receiverId)) {
      append({ id: event.id, author: sender, to: event.to.map(name).filter(Boolean),
        body: event.text, broadcast: !!event.broadcast })
    }
  }
  return { observe, snapshot: () => ({ agents: members(list()), messages: [...messages.values()] }) }
}
