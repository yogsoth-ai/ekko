#!/usr/bin/env node
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { writeFileSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { directoryScope, pipeFor, uuid, workspacePipe } from '../vscode/pipe.mjs'

const headless = process.platform === 'linux' && !process.env.EKKO_WORKSPACE_ID
const scope = headless ? directoryScope(process.cwd()) : process.env.EKKO_WORKSPACE_ID
const usage = [
  'ekko --start [--full-access] <codex|cc|pi>[:count] ...  (example: ekko --start codex:2 cc pi)',
  '  --full-access disables approvals and sandboxing for the new Codex and Claude Code sessions',
  'ekko --list',
  'ekko --send <message> --to <id> [<id> ...]',
  'ekko --close <id> [<id> ...]'
].join('\n')

async function readReply(socket) {
  socket.setEncoding('utf8')
  let body = ''
  for await (const chunk of socket.iterator({ destroyOnReturn: false })) {
    body += chunk
    if (body.endsWith('\n')) break
  }
  if (!body) throw Error('Session disconnected before replying')
  const { reply, error } = JSON.parse(body)
  if (error) throw Error(error)
  return reply
}

let boot
function startBackend(stale) {
  if (stale) rmSync(workspacePipe(scope), { force: true })
  const worker = fork(new URL('../vscode/headless.mjs', import.meta.url), [], {
    detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: { ...process.env, EKKO_WORKSPACE_ID: scope }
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
    if (headless) {
      if (!start) return
      boot ??= startBackend(err.code === 'ECONNREFUSED')
      await boot
      const started = await workspace()
      if (!started) throw Error('Could not connect to the Ekko backend')
      return started
    }
    throw Error('No Ekko terminal host for this workspace. Open a new integrated terminal.')
  }
}

async function list() {
  const socket = await workspace()
  if (!socket) return []
  socket.write('{"list":true}\n')
  try {
    return await readReply(socket)
  } finally {
    socket.destroy()
  }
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

function request(pipe, payload) {
  // Windows named pipes cannot half-close. Keep the pipe open for the reply.
  const socket = connect(pipe, () => socket.write(JSON.stringify(payload) + '\n'))
  return readReply(socket)
}

async function deliver(ids, payload) {
  if (!ids.length) throw Error(usage)
  // Validate the full list before sending anything.
  const unique = await resolveIds(ids)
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
  if (!action || action === '--help') {
    console.log(usage)
  } else if (action === '--start') {
    await startAll(args)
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
