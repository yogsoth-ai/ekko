#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { dirname, resolve } from 'node:path'
import { pipeFor, uuid, workspacePipe } from '../vscode/pipe.mjs'

const usage = [
  'ekko --start <codex|cc|pi>[:count] ...  (example: ekko --start codex:2 cc pi)',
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
  for (let root = process.cwd(); ; root = dirname(root)) {
    const socket = connect(workspacePipe(root))
    try {
      await once(socket, 'connect')
      return socket
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ECONNREFUSED') throw err
    }
    if (root === dirname(root)) throw Error('No Ekko terminal host in this VS Code workspace')
  }
}

async function list() {
  const socket = await workspace()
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

async function start(provider) {
  // A detached Node child can keep the caller's redirected stdout open on Windows.
  const receipt = '\\\\.\\pipe\\ekko-start-' + randomUUID()
  const server = createServer()
  await once(server.listen(receipt), 'listening')
  try {
    const env = {
      ...process.env,
      EKKO_NODE: process.execPath,
      EKKO_START: '"' + resolve(import.meta.dirname, '../lib/host.mjs') + '"',
      EKKO_SESSION: JSON.stringify({ provider, receipt })
    }
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Start-Process -WindowStyle Hidden -FilePath $env:EKKO_NODE -ArgumentList $env:EKKO_START -ErrorAction Stop'
    ], { windowsHide: true, env })
    const [socket] = await once(server, 'connection', { signal: AbortSignal.timeout(40000) })
    const id = await readReply(socket)
    socket.on('error', () => socket.destroy())
    socket.resume()
    return { id, socket }
  } finally {
    server.close()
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
  const targets = unique.map(id => ({ id, pipe: pipeFor(id) }))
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
