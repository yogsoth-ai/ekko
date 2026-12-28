const { setTimeout: delay } = require('node:timers/promises')
const { processes, agent } = require('./processes')
const { roster, recipients } = require('./roster')
const { call } = require('./ipc')

function validate(message) {
  if (typeof message !== 'string' || !message.trim() || /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(message)) {
    throw Error('Expected text without terminal control characters.')
  }
}

async function send(tree, rows, self, text, names) {
  const body = text.replaceAll('\r\n', '\n')
  validate(body)
  const sender = roster([self]).length ? self.title : 'terminal'
  const message = '[Ekko from ' + sender + ']\n' + body
  const targets = recipients(rows, names).map(row => {
    const live = agent(tree, row.pid)
    if (!live || live.type !== row.type) throw Error('No live agent in ' + row.title)
    return { ...row, agentPid: live.pid }
  })
  const results = await Promise.allSettled(targets.map(({ endpoint, title, pid, agentPid }) =>
    call(endpoint, { action: 'send', title, pid, agentPid, message })
  ))
  const summary = results.map((result, i) => result.status === 'fulfilled'
    ? 'Submitted to ' + targets[i].title
    : targets[i].title + ': ' + result.reason.message).join('\n')
  if (results.some(r => r.status === 'rejected')) throw Error(summary)
  return summary
}

const queues = new WeakMap()
let pending
function inspect() {
  return pending ??= processes().finally(() => { pending = undefined })
}

function submit(terminal, { title, pid, agentPid, message }, lookup = inspect) {
  const previous = queues.get(terminal) ?? Promise.resolve()
  const next = previous.then(async () => {
    validate(message)
    const live = agent(await lookup(), pid)
    if (!live || live.pid !== agentPid || live.type !== roster([{ title }])[0]?.type) {
      throw Error('No matching live agent in ' + title)
    }
    function check() {
      if (terminal.exitStatus || terminal.name !== title) throw Error('Terminal changed during delivery.')
      process.kill(agentPid, 0)
    }
    check()
    terminal.sendText('\x1b[200~' + message + '\x1b[201~', false)
    await delay(400)
    check()
    terminal.sendText('', true)
  })
  queues.set(terminal, next.catch(() => {}))
  return next
}

module.exports = { send, submit }
