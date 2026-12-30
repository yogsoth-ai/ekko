import { spawn, execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { attach } from './bridge.mjs'

const shell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
const token = randomBytes(32).toString('hex')
const digest = createHash('sha256').update(token).digest('hex')
// Inherit the VS Code console so closing its tab also closes the app server on Windows.
const server = spawn(shell, ['-NoProfile', '-Command',
  'codex app-server --listen ws://127.0.0.1:0 --ws-auth capability-token --ws-token-sha256 ' + digest
])
let tui, ws, bridge, stopped
function stop() {
  if (stopped) return
  stopped = true
  bridge?.destroy()
  ws?.close()
  // Each npm launcher owns a native child. Only stop the two trees started here.
  for (const child of [tui, server]) {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) continue
    try {
      execFileSync(join(process.env.SystemRoot, 'System32/taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'],
        { windowsHide: true, stdio: 'ignore' })
    } catch { /* The child may have exited first. */ }
  }
}

async function run() {
  const url = await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.once('exit', () => reject(Error('Codex app-server exited')))
    for (const input of [server.stdout, server.stderr]) {
      createInterface({ input }).on('line', line => {
        const endpoint = line.match(/listening on:\s*(ws:\/\/127\.0\.0\.1:\d+)\s*$/)
        if (endpoint) resolve(endpoint[1])
      })
    }
  })
  ws = new WebSocket(url, { headers: { Authorization: 'Bearer ' + token } })
  await once(ws, 'open', { signal: AbortSignal.timeout(10000) })

  let serial = 0, threadId, busy = false, idle
  const pending = new Map()
  function rpc(method, params) {
    const id = ++serial
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async function ask(text) {
    if (busy) throw Error('Codex is busy. Try again after this turn.')
    const finished = new Promise(resolve => { idle = resolve })
    const { turn } = await rpc('turn/start', {
      threadId, input: [{ type: 'text', text: '[Ekko] ' + text, text_elements: [] }]
    })
    await finished
    // A second connection sees thread status, not the TUI's streamed turn items.
    const { data } = await rpc('thread/turns/list', { threadId, limit: 2, itemsView: 'full' })
    const result = data.find(item => item.id === turn.id)
    if (!result) throw Error('Missing Codex turn ' + turn.id)
    if (result.status !== 'completed') throw Error(result.error?.message || result.status)
    return result.items.findLast(item => item.type === 'agentMessage')?.text
  }

  ws.onmessage = event => {
    const { id, method, params, result, error } = JSON.parse(event.data)
    if (!method && pending.has(id)) {
      const call = pending.get(id)
      pending.delete(id)
      if (error) call.reject(Error(error.message))
      else call.resolve(result)
    } else if (method === 'thread/started' && !threadId) {
      threadId = params.thread.id
      bridge = attach(process.env.EKKO_BRIDGE, threadId, ask, stop)
    } else if (method === 'thread/status/changed' && params.threadId === threadId) {
      busy = params.status.type === 'active'
      if (!busy) idle?.()
    }
  }
  ws.onclose = stop
  await rpc('initialize', { clientInfo: { name: 'ekko', version: '0.3.0' } })
  ws.send(JSON.stringify({ method: 'initialized' }))
  tui = spawn(shell, ['-NoProfile', '-Command',
    'codex --remote ' + url + ' --remote-auth-token-env EKKO_CODEX_AUTH'
  ], { stdio: 'inherit', env: { ...process.env, EKKO_CODEX_AUTH: token } })
  await once(tui, 'exit')
}

try {
  await run()
} finally {
  stop()
}
