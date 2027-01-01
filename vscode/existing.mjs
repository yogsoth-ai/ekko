import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { open, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { nativeCommand } from './launch.mjs'
import { pipeFor, request } from './pipe.mjs'

async function files(dir) {
  try {
    return await readdir(dir, { recursive: true })
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
}

async function header(file) {
  const input = createReadStream(file, { encoding: 'utf8', highWaterMark: 4096 })
  try {
    for await (const line of createInterface({ input })) return JSON.parse(line)
  } finally {
    input.destroy()
  }
}

// The lock file outlives the process. Windows refuses a read only while the writer holds it.
async function locked(file) {
  let handle
  try {
    handle = await open(file, 'r')
    await handle.read(Buffer.alloc(1), 0, 1, 0)
    if (process.platform === 'win32') return false
    // Linux flock is advisory. An abandoned lock file alone is not a live thread.
    const { dev, ino } = await handle.stat({ bigint: true })
    const major = (dev >> 8n) & 0xfffn
    const minor = (dev & 255n) | ((dev >> 12n) & ~255n)
    const locks = await readFile('/proc/locks', 'utf8')
    return locks.split('\n').some(line => {
      const match = line.match(/ FLOCK\s+ADVISORY\s+WRITE\s+\d+\s+([\da-f]+):([\da-f]+):(\d+) /i)
      return !!match && BigInt('0x' + match[1]) === major && BigInt('0x' + match[2]) === minor && BigInt(match[3]) === ino
    })
  } catch (err) {
    if (err.code === 'ENOENT') return false
    if (err.code === 'EBUSY') return true
    throw err
  } finally {
    await handle?.close()
  }
}

// Start at EOF for each request. Never replay a transcript or match a different user turn.
export async function follow(file, post, accept, signal) {
  const handle = await open(file, 'r')
  try {
    let { size: offset } = await handle.stat()
    await post()
    const buffer = Buffer.alloc(65536)
    let pending = Buffer.alloc(0)
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(300000)])
    while (!timeout.aborted) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
      if (!bytesRead) {
        await delay(200, undefined, { signal: timeout })
        continue
      }
      offset += bytesRead
      pending = Buffer.concat([pending, buffer.subarray(0, bytesRead)])
      let end
      while ((end = pending.indexOf(10)) >= 0) {
        const line = pending.toString('utf8', 0, end)
        pending = pending.subarray(end + 1)
        if (!line.trim()) continue
        const reply = accept(JSON.parse(line))
        if (reply !== undefined) return reply
      }
    }
    throw Error('Session closed or reply timed out')
  } finally {
    await handle.close()
  }
}

export function codexReply(id, prompt) {
  let turn
  return ({ type, payload }) => {
    if (type !== 'event_msg') return
    if (payload.type === 'item_completed' && payload.thread_id === id && payload.item?.type === 'UserMessage') {
      if (turn && payload.turn_id === turn) throw Error('Codex received another message during this turn')
      if (payload.item.content.some(part => part.type === 'text' && part.text === prompt)) turn = payload.turn_id
    }
    if (!turn || payload.turn_id !== turn) return
    if (payload.type === 'turn_aborted') throw Error('Codex interrupted')
    if (payload.type === 'task_complete') return payload.last_agent_message ?? ''
  }
}

export async function codexSession(id) {
  const home = process.env.CODEX_HOME || join(homedir(), '.codex')
  const active = () => locked(join(home, 'thread-writer-locks', id + '.lock'))
  if (!await active()) throw Error('No running Codex session matches ' + id)
  const dir = join(home, 'sessions')
  const path = (await files(dir)).find(path => path.endsWith('-' + id + '.jsonl'))
  if (!path) throw Error('Missing local Codex session metadata')
  const file = join(dir, path)
  const meta = await header(file)
  if (meta?.type !== 'session_meta' || meta.payload.id !== id) throw Error('Invalid Codex session metadata')
  const cwd = meta.payload.cwd
  return {
    cwd, active,
    ask(text, signal) {
      const prompt = '[Ekko] ' + text
      const post = () => {
        const options = { cwd, windowsHide: true, timeout: 15000, signal }
        if (process.platform === 'win32') {
          const [exe, ...args] = nativeCommand([
            'codex queue --thread $env:EKKO_THREAD --message ($env:EKKO_PROMPT -replace \'(\\\\*)"\', \'$1$1\\"\')'
          ])
          options.env = { ...process.env, EKKO_THREAD: id, EKKO_PROMPT: prompt }
          return promisify(execFile)(exe, args, options)
        }
        return promisify(execFile)('codex', ['queue', '--thread', id, '--message', prompt], options)
      }
      return follow(file, post, codexReply(id, prompt), signal)
    }
  }
}

export async function claudeSession(id, scope) {
  const address = pipeFor(id, id, 'claude')
  const probe = () => request(address, { info: true }, AbortSignal.timeout(2000))
  const info = await probe().catch(() => null)
  if (info?.id !== id) {
    throw Error('Claude needs its Ekko hook. Start with claude --settings "$(ekko claude-settings)", then run ekko attach inside Claude.')
  }
  if (info.scope && info.scope !== scope) throw Error('Claude belongs to another workspace')
  return {
    cwd: info.cwd,
    active: async () => (await probe()).id === id,
    ask: (text, signal) => request(address, { text, scope }, signal)
  }
}
