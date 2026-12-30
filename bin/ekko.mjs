#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { ownerPipe, pipeFor, uuid, workspacePipe } from '../vscode/pipe.mjs'

let scope = process.env.EKKO_WORKSPACE_ID
const native = process.env.PI_SESSION_ID || process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID
const usage = [
  'ekko --start <codex|cc|pi>[:count] ...  (example: ekko --start codex:2 cc pi)',
  'ekko --attach <session-uuid>',
  'ekko --chat',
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

async function workspace() {
  const socket = connect(workspacePipe(scope))
  try {
    await once(socket, 'connect')
    return socket
  } catch (err) {
    if (err.code !== 'ENOENT' && err.code !== 'ECONNREFUSED') throw err
    throw Error('No Ekko terminal host for this workspace. Open a new integrated terminal.')
  }
}

async function hostRequest(payload) {
  const socket = await workspace()
  try {
    socket.write(JSON.stringify(payload) + '\n')
    return await readReply(socket)
  } finally {
    socket.destroy()
  }
}

const list = () => hostRequest({ list: true })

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

async function start(provider) {
  const socket = await workspace()
  try {
    socket.write(JSON.stringify({ provider, cwd: process.cwd() }) + '\n')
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
        batch.push(start(provider))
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
  let from = process.env.EKKO_TERMINAL_ID
  if (!payload.stop && !from && uuid.test(native)) {
    // An unavailable observer must not prevent direct delivery by UUID.
    const members = await list().catch(() => [])
    from = members.find(row => row.attached && row.sessionId === native.toLowerCase())?.terminalId
  }
  if (!payload.stop && uuid.test(from)) {
    // Every recipient sees the same send ID, even when replies arrive out of order.
    payload = { ...payload, id: randomUUID(), from, to: unique }
  }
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
  // A previously attached agent may predate the extension's terminal environment.
  if (!scope && uuid.test(native) && ['--list', '--send', '--close', '--chat'].includes(action)) {
    scope = await readReply(connect(ownerPipe(native))).catch(() => undefined)
  }
  if (!action || action === '--help') {
    console.log(usage)
  } else if (action === '--start') {
    await startAll(args)
  } else if (action === '--attach' && args.length === 1 && uuid.test(args[0])) {
    const attach = args[0].toLowerCase()
    const piFile = process.env.PI_SESSION_ID?.toLowerCase() === attach ? process.env.PI_SESSION_FILE : undefined
    const row = await hostRequest({ attach, cwd: process.cwd(), piFile })
    if (row.outbound) console.error('Send only. ' + row.outbound)
    console.log(row.sessionId)
  } else if (action === '--chat' && !args.length) {
    await hostRequest({ chat: true })
  } else if (action === '--list' && !args.length) {
    const rows = await list()
    console.log('AGENT\tSESSION UUID                        \tTERMINAL UUID')
    for (const { provider, sessionId, terminalId, attached, outbound } of rows) {
      const label = outbound ? '(attached, send only)' : '(attached)'
      console.log([provider, sessionId, attached ? label : terminalId].join('\t'))
    }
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
