import { randomUUID } from 'node:crypto'
import { recipients } from '../app/media/mentions.js'
import { pipeFor, request, uuid } from './pipe.mjs'

const labels = { codex: 'Codex', cc: 'Claude', pi: 'Pi' }

function name(row) {
  // Codex IDs started together often share the same timestamp prefix.
  return labels[row.provider] + ' · ' + row.sessionId.slice(-8)
}

export function channel(publish, scope) {
  const messages = new Map()
  let agents = []
  const refresh = () => publish({ agents, messages: [...messages.values()] })
  function append(message) {
    messages.set(message.id, { stamp: Date.now(), ...message })
    if (messages.size > 200) messages.delete(messages.keys().next().value)
    refresh()
  }
  function observe(rows, receiver, event) {
    if (receiver) {
      if (!uuid.test(event?.id)) return
      const reply = typeof event.reply === 'string'
      const id = reply ? event.id + '/' + receiver.sessionId : event.id
      if (messages.has(id)) return
      const sender = rows.find(row => row.terminalId === event.from)
      const body = reply ? event.reply : event.text
      if (typeof body !== 'string' || !body.trim()) return
      let author, to
      if (reply) {
        const target = messages.get(event.id)?.author ?? (sender && name(sender))
        if (!target) return
        author = name(receiver)
        to = [target]
      } else {
        if (!sender || !Array.isArray(event.to) || !event.to.includes(receiver.sessionId)) return
        author = name(sender)
        to = event.to.map(id => rows.find(row => row.sessionId === id)).filter(Boolean).map(name)
      }
      return append({ id, author, to, body })
    }
    agents = rows.map(row => ({ id: row.sessionId, name: name(row), outbound: row.outbound }))
    refresh()
  }

  function send({ text, to }, user = 'user') {
    if (typeof text !== 'string' || !text.trim()) throw Error('请输入消息')
    const route = recipients(text, agents)
    if (!Array.isArray(to) || to.length !== route.to.length || route.to.some((id, i) => id !== to[i])) {
      throw Error('成员已变化，请核对收件人后重试')
    }
    const targets = to.map(id => agents.find(a => a.id === id))
    const id = randomUUID()
    append({ id, author: user, mine: true, to: targets.map(a => a.name), body: text, broadcast: route.broadcast })
    return Promise.all(targets.map(async agent => {
      const replyId = id + '/' + agent.id
      try {
        const body = await request(pipeFor(scope, agent.id), { text, user })
        append({ id: replyId, author: agent.name, to: [user], toUser: true, body })
      } catch (err) {
        const body = err.code === 'ENOENT' ? '会话已离线' : err.message
        append({ id: replyId, author: 'Ekko', to: [agent.name], body, failed: true })
      }
    }))
  }
  return { observe, send }
}
