import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

async function request(pipe, payload) {
  // Windows named pipes cannot half-close. Keep the pipe open for the reply.
  const socket = connect(pipe, () => socket.write(JSON.stringify(payload) + '\n'))
  await readReply(socket)
}

async function readReply(socket) {
  socket.setEncoding('utf8')
  let body = ''
  for await (const chunk of socket) body += chunk
  if (!body) throw Error('Session disconnected before replying')
  const { reply, error } = JSON.parse(body)
  if (error) throw Error(error)
  print(reply)
}

// PowerShell 5 decodes native stdout using the console code page, which may be GBK.
function print(text) {
  console.log(Buffer.from(text).toString('base64'))
}

async function startHost(provider, name, pipe) {
  // A detached Node child can keep the caller's redirected stdout open on Windows.
  const receipt = '\\\\.\\pipe\\ekko-start-' + randomUUID()
  const server = createServer()
  await once(server.listen(receipt), 'listening')
  try {
    const host = resolve(import.meta.dirname, '../lib/host.mjs')
    const env = { ...process.env, EKKO_NODE: process.execPath, EKKO_START: '"' + host + '"',
      EKKO_SESSION: JSON.stringify({ provider, name, pipe, receipt }) }
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Start-Process -WindowStyle Hidden -FilePath $env:EKKO_NODE -ArgumentList $env:EKKO_START -ErrorAction Stop'
    ], { windowsHide: true, env })
    const [socket] = await once(server, 'connection', { signal: AbortSignal.timeout(40000) })
    await readReply(socket)
  } finally {
    server.close()
  }
}

const provider = process.argv[2]
const args = JSON.parse(readFileSync(0, 'utf8'))
const start = args[0]?.toLowerCase() === '-start'
const stop = args[0]?.toLowerCase() === '-stop'
const [name, text] = start || stop ? args.slice(1) : args
try {
  if (args.length !== 2 || !name.trim() || (!start && !stop && !text.trim())) {
    throw Error('Usage: ' + provider + '.ps1 -Start NAME  |  NAME MESSAGE  |  -Stop NAME')
  }
  const key = JSON.stringify([homedir(), import.meta.dirname, provider, name])
  const pipe = '\\\\.\\pipe\\ekko-' + createHash('sha256').update(key).digest('hex')
  if (start) await startHost(provider, name, pipe)
  else await request(pipe, { stop, text })
} catch (err) {
  const missing = err.code === 'ENOENT' || err.code === 'ECONNREFUSED'
  print(missing ? 'Not running: ' + provider + ' ' + name : err.message)
  process.exitCode = 1
}
