#!/usr/bin/env node
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { directoryScope, ownerPipe, pipeFor, readReply, request, uuid, workspacePipe } from '../vscode/pipe.mjs'
import { claudeSettingsPath } from '../vscode/launch.mjs'
import { members } from '../vscode/channel.mjs'
import { recipients } from '../vscode/mentions.mjs'

const outside = !process.env.EKKO_WORKSPACE_ID
const claudeId = process.env.CLAUDE_CODE_SESSION_ID
const self = claudeId || process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID
let scope = outside ? directoryScope(process.cwd()) : process.env.EKKO_WORKSPACE_ID
const usage = [
  'ekko attach   (alias: --attach)   Run inside the current Codex or Claude Code session',
  'ekko detach   (alias: --detach)   Disconnect this session without closing its terminal',
  'ekko claude-settings [--full-access]   Print the file path for claude --settings',
  'ekko --start [--full-access] <codex|cc|pi>[:count] ...  (example: ekko --start codex:2 cc pi)',
  '  --full-access disables approvals and sandboxing for the new Codex and Claude Code sessions',
  'ekko --list',
  'ekko --chat [--json]   Show the current channel and its members',
  'ekko --chat <message>   Post to everyone else or @mention recipients',
  'ekko --send <message> --to <id> [<id> ...]',
  'ekko --close <id> [<id> ...]'
].join('\n')

let boot
function startBackend() {
  const env = { ...process.env, EKKO_WORKSPACE_ID: scope }
  // The shared host must not inherit the first caller's private inbox or identity.
  for (const name of ['CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'CODEX_TOOL_CALL_ID', 'CLAUDECODE',
    'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN']) delete env[name]
  const worker = fork(new URL('../vscode/headless.mjs', import.meta.url), [], {
    detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env
  })
  worker.unref()
  return new Promise((resolve, reject) => {
    worker.once('error', reject)
    worker.once('message', ({ error }) => error ? reject(Error(error)) : resolve())
    worker.once('exit', () => reject(Error('Ekko backend failed to start')))
  })
}

async function workspace(start = false) {
  const socket = connect(workspacePipe(scope))
  try {
    await once(socket, 'connect')
    return socket
  } catch (err) {
    if (err.code !== 'ENOENT' && err.code !== 'ECONNREFUSED') throw err
    if (outside) {
      if (!start) return
      boot ??= startBackend()
      await boot
      const started = await workspace()
      if (!started) throw Error('Could not connect to the Ekko backend')
      return started
    }
    throw Error('No Ekko terminal host for this workspace. Open a new integrated terminal.')
  }
}

async function hostRequest(payload, start = false) {
  const socket = await workspace(start)
  if (!socket) return []
  try {
    socket.write(JSON.stringify(payload) + '\n')
    return await readReply(socket)
  } finally {
    socket.destroy()
  }
}

let roster
const list = () => roster ??= hostRequest({ list: true })

const terminal = process.env.EKKO_TERMINAL_ID
function sender(rows) {
  return rows.find(row => (uuid.test(terminal) && row.terminalId === terminal) ||
    (uuid.test(self) && row.sessionId === self.toLowerCase()))?.sessionId
}

async function chat(args) {
  if (!args.length || args[0] === '--json') {
    const result = await hostRequest({ chat: true })
    const state = Array.isArray(result) ? { agents: [], messages: [] } : result
    if (args.length) return console.log(JSON.stringify(state))
    console.log('Ekko · ' + state.agents.length + ' online')
    for (const agent of state.agents) console.log(agent.name + '\t' + agent.id)
    for (const { stamp, author, to, body, failed } of state.messages) {
      const time = new Date(stamp).toLocaleTimeString()
      console.log('[' + time + '] ' + author + ' → ' + to.join(', ') + (failed ? ' (error)' : '') + '\n' + body)
    }
    return
  }
  if (!args[0].trim() || args[0].startsWith('--')) throw Error(usage)
  const rows = await list()
  const from = sender(rows)
  if (!from && (self || terminal)) throw Error('Run ekko attach in this session before posting to the channel')
  const { to, broadcast } = recipients(args[0], members(rows))
  const targets = broadcast ? to.filter(id => id !== from) : to
  if (!targets.length) throw Error('No other members in this channel')
  await deliver(targets, { text: args[0], broadcast, from: from ?? 'user' })
}

async function register(args, detach) {
  if (!uuid.test(self)) throw Error('Run ekko attach or detach inside a Codex or Claude Code session')
  const id = self.toLowerCase()
  if (args.length > 1 || (args.length && args[0].toLowerCase() !== id)) {
    throw Error('Only the current session can attach or detach itself')
  }
  if (detach) return deliver([id], { stop: true, detach: true })
  // Older hosts treat a request containing "provider" as permission to open another terminal.
  const row = await hostRequest({ attach: id, native: claudeId ? 'cc' : 'codex', cwd: process.cwd() }, true)
  if (row.sessionId !== id) throw Error('The installed Ekko host does not support self-attachment')
  console.log(id)
}

async function resolveIds(ids) {
  let sessions
  const targets = new Set()
  for (const input of ids) {
    const id = input.toLowerCase()
    if (uuid.test(id)) {
      targets.add(id)
      continue
    }
    if (!/^[a-f0-9][a-f0-9-]{3,34}$/.test(id)) throw Error('Expected a session UUID or prefix: ' + input)
    sessions ??= await list()
    const matches = sessions.filter(row => row.sessionId.startsWith(id))
    if (!matches.length) throw Error('No session matches ' + input)
    if (matches.length > 1) throw Error('Ambiguous session prefix ' + input + '. Use a longer ID.')
    targets.add(matches[0].sessionId)
  }
  return [...targets]
}

async function start(provider, fullAccess) {
  const socket = await workspace(true)
  try {
    socket.write(JSON.stringify({ provider, cwd: process.cwd(), fullAccess }) + '\n')
    const id = await readReply(socket)
    if (!uuid.test(id)) throw Error('Invalid session UUID from terminal')
    socket.on('error', () => socket.destroy())
    socket.resume()
    return { id, socket }
  } catch (err) {
    socket.destroy()
    throw err
  }
}

async function startAll(args) {
  if (outside && process.platform === 'win32') throw Error('Open a new integrated terminal in a VS Code workspace with Ekko enabled')
  const fullAccess = args.includes('--full-access')
  if (fullAccess) args.splice(args.indexOf('--full-access'), 1)
  // PowerShell splits "codex: 2" into two arguments. Check all groups before launching.
  const groups = args.join(' ').replace(/\s*:\s*/g, ':').split(/\s+/).map(spec => {
    const match = /^(codex|cc|pi)(?::([1-9]\d*))?$/.exec(spec)
    if (!match) throw Error(usage)
    const count = Number(match[2] ?? 1)
    if (!Number.isSafeInteger(count)) throw Error('Invalid count: ' + spec)
    return { provider: match[1], count }
  })
  const sessions = []
  // Limit simultaneous CLI startups and keep the original order even on partial failure.
  const batch = []
  async function collect() {
    const results = await Promise.allSettled(batch.splice(0))
    for (const result of results) {
      if (result.status === 'fulfilled') sessions.push(result.value)
    }
    const failure = results.find(result => result.status === 'rejected')
    if (failure) throw failure.reason
    if (sessions.some(({ socket }) => socket.destroyed || socket.readableEnded)) {
      throw Error('An agent exited during startup')
    }
  }
  try {
    for (const { provider, count } of groups) {
      for (let i = 0; i < count; i++) {
        batch.push(start(provider, fullAccess))
        if (batch.length === 3) await collect()
      }
    }
    if (batch.length) await collect()
    // Hosts release unclaimed sessions if this command exits before delivering the IDs.
    writeFileSync(1, sessions.map(session => session.id).join('\n') + '\n')
    for (const { socket } of sessions) socket.end('1')
  } catch (err) {
    for (const { socket } of sessions) socket.destroy()
    throw err
  }
}

async function deliver(ids, payload) {
  if (!ids.length) throw Error(usage)
  // Validate the full list before sending anything.
  const unique = await resolveIds(ids)
  if (payload.text) {
    const from = payload.from ?? ((self || terminal) && sender(await list().catch(() => [])))
    if (unique.includes(from) || (self && unique.includes(self.toLowerCase()))) {
      throw Error('Sending to your own session would wait for the current turn. Select another session.')
    }
    if (from) payload = { ...payload, id: randomUUID(), from, to: unique }
  }
  const targets = unique.map(id => ({ id, pipe: pipeFor(scope, id, payload.stop ? 'close' : 'session') }))
  await Promise.all(targets.map(async ({ id, pipe }) => {
    const label = '[' + id + '] '
    try {
      const reply = await request(pipe, payload)
      console.log(targets.length > 1 && !payload.stop ? label + reply : reply)
    } catch (err) {
      const missing = err.code === 'ENOENT' || err.code === 'ECONNREFUSED'
      console.error(label + (missing ? 'Not running' : err.message))
      process.exitCode = 1
    }
  }))
}

const [action, ...args] = process.argv.slice(2)
try {
  // Agent tools can change directory after registration. Retain the original workspace.
  if (outside && uuid.test(self) && action && action !== '--help') {
    try {
      scope = await request(ownerPipe(self), { scope: true })
    } catch (error) {
      if (!['ENOENT', 'ECONNREFUSED'].includes(error.code)) throw error
    }
  }
  if (!action || action === '--help') {
    console.log(usage)
  } else if (action === 'claude-settings' && (!args.length || (args.length === 1 && args[0] === '--full-access'))) {
    console.log(claudeSettingsPath(args.length === 1))
  } else if (['attach', '--attach', 'detach', '--detach'].includes(action)) {
    await register(args, action.endsWith('detach'))
  } else if (action === '--start') {
    await startAll(args)
  } else if (['chat', '--chat'].includes(action) && args.length <= 1) {
    await chat(args)
  } else if (action === '--list' && !args.length) {
    const rows = await list()
    console.log('AGENT\tSESSION UUID                        \tTERMINAL UUID')
    for (const { provider, sessionId, terminalId } of rows) console.log([provider, sessionId, terminalId].join('\t'))
  } else if (action === '--close') {
    await deliver(args, { stop: true })
  } else if (action === '--send' && args[0]?.trim() && args[1] === '--to') {
    await deliver(args.slice(2), { text: args[0] })
  } else {
    throw Error(usage)
  }
} catch (err) {
  console.error(err.message)
  process.exitCode = 1
}
