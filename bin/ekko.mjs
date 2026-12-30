#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

const usage = [
  'ekko --start <name> [--agent codex|claude|pi]  (default: codex)',
  'ekko --send <message> --to <name> [<name> ...]',
  'ekko --close <name>'
].join('\n')

function pipeFor(name) {
  const key = JSON.stringify([homedir(), name])
  return '\\\\.\\pipe\\ekko-' + createHash('sha256').update(key).digest('hex')
}

async function readReply(socket) {
  socket.setEncoding('utf8')
  let body = ''
  for await (const chunk of socket) body += chunk
  if (!body) throw Error('Session disconnected before replying')
  const { reply, error } = JSON.parse(body)
  if (error) throw Error(error)
  return reply
}

async function start(name, provider) {
  // A detached Node child can keep the caller's redirected stdout open on Windows.
  const receipt = '\\\\.\\pipe\\ekko-start-' + randomUUID()
  const server = createServer()
  await once(server.listen(receipt), 'listening')
  try {
    const env = {
      ...process.env,
      EKKO_NODE: process.execPath,
      EKKO_START: '"' + resolve(import.meta.dirname, '../lib/host.mjs') + '"',
      EKKO_SESSION: JSON.stringify({ provider, name, pipe: pipeFor(name), receipt })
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

async function request(name, payload) {
  // Windows named pipes cannot half-close. Keep the pipe open for the reply.
  const socket = connect(pipeFor(name), () => socket.write(JSON.stringify(payload) + '\n'))
  try {
    return await readReply(socket)
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') throw Error('Not running: ' + name)
    throw err
  }
}

const [action, value, option, ...args] = process.argv.slice(2)
const validName = name => name?.trim() && !name.startsWith('-')
try {
  if (!action || action === '--help') {
    console.log(usage)
  } else if (action === '--start' && validName(value)) {
    if (option !== undefined && (option !== '--agent' || args.length !== 1 || !['codex', 'claude', 'pi'].includes(args[0]))) {
      throw Error(usage)
    }
    console.log(await start(value, args[0] ?? 'codex'))
  } else if (action === '--close' && validName(value) && option === undefined) {
    console.log(await request(value, { stop: true }))
  } else if (action === '--send' && value?.trim() && option === '--to' && args.length && args.every(validName)) {
    const names = [...new Set(args)]
    await Promise.all(names.map(async name => {
      const prefix = names.length > 1 ? '[' + name + '] ' : ''
      try {
        console.log(prefix + await request(name, { text: value }))
      } catch (err) {
        console.error(prefix + err.message)
        process.exitCode = 1
      }
    }))
  } else {
    throw Error(usage)
  }
} catch (err) {
  console.error(err.message)
  process.exitCode = 1
}
