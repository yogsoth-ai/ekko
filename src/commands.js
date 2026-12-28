const { windows, call } = require('./ipc')
const { processes, ancestors, caller, agent } = require('./processes')
const { roster } = require('./roster')
const { send } = require('./send')

const usage = [
  'ekko --list',
  'ekko --name "Sirelia"',
  'ekko --icon list',
  'ekko --icon "openai"',
  'ekko --send "message" --to "Bob" "Rin"'
].join('\n')

async function project(tree) {
  const endpoints = windows()
  if (!endpoints.length) throw Error('Open a project with the lxxii-labs.ekko extension installed.')
  const id = process.env.EKKO_WINDOW_ID
  const candidates = id ? endpoints.filter(w => w.id === id) : endpoints
  if (!candidates.length) throw Error('Stale VS Code window. Open a new integrated terminal.')
  const bash = process.platform === 'win32' && Number(process.env.EKKO_BASH_PID)
  const start = tree.get(bash)?.shell ? bash : process.ppid
  const owns = w => call(w, { action: 'owns', pids: ancestors(tree, start) })
  const claims = await Promise.allSettled(candidates.map(owns))
  const matches = candidates.filter((_, i) => claims[i].value)
  if (matches.length !== 1) throw Error('Cannot identify the calling terminal. In VS Code, start Codex with --no-daemon.')
  const [owner] = matches
  const peers = endpoints.filter(w => w.workspace === owner.workspace)
  const rows = (await Promise.all(peers.map(async endpoint =>
    (await call(endpoint, { action: 'snapshot' })).map(row => ({ ...row, endpoint }))
  ))).flat()
  return { self: caller(tree, rows, start), rows: roster(rows) }
}

async function run(args, tree) {
  const [command, value] = args
  if (!args.length || (command === '--help' && args.length === 1)) return usage
  const list = command === '--list' && args.length === 1
  const edit = ['--name', '--icon'].includes(command) && args.length === 2
  const delivery = command === '--send' && args[2] === '--to' && args.length >= 4
  if (!list && !edit && !delivery) throw Error(usage)
  if (edit && (!value.trim() || /[\x00-\x1f\x7f-\x9f]/.test(value))) throw Error(usage)
  tree ??= await processes()
  const { self, rows } = await project(tree)
  if (delivery) return send(tree, rows, self, value, args.slice(3))
  const { endpoint, pid } = self
  const titles = rows.map(row => row.title)
  if (list) return titles
  if (command === '--icon') {
    if (value === 'list') return call(endpoint, { action: 'icons' })
    if (!/^[\w-]+$/.test(value) || value.startsWith('--')) throw Error(usage)
    return call(endpoint, { action: 'edit', pid, icon: value })
  }
  const name = value.trim()
  if (roster([{ title: name }]).length) throw Error('Pass the bare name. Ekko adds the agent type.')
  if (rows.some(row => row.pid !== pid && row.name.toLowerCase() === name.toLowerCase())) {
    throw Error('Name already in use: ' + name + '\n' + JSON.stringify(titles))
  }
  const live = agent(tree, pid)
  if (!live) throw Error('Expected one running agent in the calling terminal.')
  return call(endpoint, { action: 'edit', pid, title: name + ' (' + live.type + ')' })
}

module.exports = { run, usage }
