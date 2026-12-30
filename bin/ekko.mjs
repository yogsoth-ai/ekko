#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { resolve } from 'node:path'
import { pipeFor } from '../lib/pipe.mjs'

const usage = [
  'ekko --start <codex|cc|pi>',
  'ekko --send <message> --to <id> [<id> ...]',
  'ekko --close <id> [<id> ...]'
].join('\n')

async function readReply(socket) {
  socket.setEncoding('utf8')
  let body = ''
  for await (const chunk of socket) body += chunk
  if (!body) throw Error('Session disconnected before replying')
  const { reply, error } = JSON.parse(body)
  if (error) throw Error(error)
  return reply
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
    return await readReply(socket)
  } finally {
    server.close()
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
  const unique = new Set(ids.map(id => id.toLowerCase()))
  const targets = [...unique].map(id => ({ id, pipe: pipeFor(id) }))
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
  } else if (action === '--start' && args.length === 1 && ['codex', 'cc', 'pi'].includes(args[0])) {
    console.log(await start(args[0]))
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
