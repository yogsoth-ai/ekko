const vscode = require('vscode')
const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { workspaceKey, listen } = require('./ipc')
const { edit, icons } = require('./appearance')
const { submit } = require('./send')

async function snapshot() {
  return Promise.all(vscode.window.terminals.filter(t => !t.exitStatus).map(async terminal => ({
    pid: await Promise.race([terminal.processId, delay(800, undefined, { ref: false })]),
    title: terminal.name
  })))
}

async function handle(request) {
  if (request.action === 'owns') return (await snapshot()).some(t => request.pids.includes(t.pid))
  if (request.action === 'snapshot') return snapshot()
  if (request.action === 'icons') return icons()
  if (request.action === 'edit') return edit(request)
  if (request.action === 'send') {
    const matches = vscode.window.terminals.filter(t => !t.exitStatus && t.name === request.title)
    if (matches.length !== 1 || await matches[0].processId !== request.pid) throw Error('Target changed.')
    return submit(matches[0], request)
  }
  throw Error('Unknown Ekko action.')
}

exports.activate = async context => {
  const id = randomUUID()
  const endpoint = { id, key: randomUUID(), workspace: workspaceKey(vscode.workspace, id) }
  context.environmentVariableCollection.persistent = false
  context.environmentVariableCollection.replace('EKKO_WINDOW_ID', id)
  context.subscriptions.push(await listen(endpoint, handle))
}
