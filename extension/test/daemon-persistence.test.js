'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { ensureDaemon } = require('../daemon-client')

function setupFakeCodexBin(baseDir) {
  const binDir = path.join(baseDir, 'fake-bin')
  const scriptPath = path.join(binDir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
  fs.mkdirSync(path.dirname(scriptPath), { recursive: true })
  // Real interactive CLI running inside ConPTY: renders Codex prompt, reports its PID,
  // and handles Ekko pasted lines + /exit while staying alive across UI client disconnects.
  fs.writeFileSync(scriptPath, `'use strict'
const { execFileSync } = require('node:child_process')
process.stdin.setRawMode?.(true)
process.stdin.resume()
process.stdin.setEncoding('utf8')
process.stdout.write('CLI_PID:' + process.pid + '\\r\\n')
process.stdout.write('› Ask Codex to do anything')
let buf = ''
process.stdin.on('data', chunk => {
  const clean = chunk.replace(/\\x1b\\[20[01]~/g, '')
  buf += clean
  if (!buf.includes('\\r') && !buf.includes('\\n')) return
  const line = buf.trim()
  buf = ''
  if (line === '/exit') {
    process.stdout.write('bye\\r\\n')
    process.exit(0)
  }
  if (line.includes('ping-before-drop')) {
    process.stdout.write('\\x1b[2J\\x1b[HCLI_PID:' + process.pid + '\\r\\nEsc to interrupt\\r\\n› Ask Codex to do anything')
    setTimeout(() => {
      process.stdout.write('\\x1b[2J\\x1b[HCLI_PID:' + process.pid + '\\r\\nDONE_PID:' + process.pid + '\\r\\n› Ask Codex to do anything')
      try {
        execFileSync(process.execPath, [process.env.EKKO_CHAT, 'say', '@Pthahnix alive-after-disconnect:' + process.pid], {
          env: process.env,
          stdio: 'ignore'
        })
      } catch {}
    }, 350)
  }
})
`)
  return binDir
}

function stripAnsi(s) {
  return s.replace(/\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-9;?]*[ -/]*[@-~])/g, '')
}

async function waitFor(predicate, timeoutMs = 10000, stepMs = 50) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const val = await predicate()
    if (val) return val
    await new Promise(r => setTimeout(r, stepMs))
  }
  throw new Error('timed out waiting for condition')
}

test('real ConPTY CLI survives abrupt thin-client disconnect and completes Ekko reply before Client B reconnects', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-persist-'))
  fs.mkdirSync(path.join(root, 'channel'), { recursive: true })
  fs.writeFileSync(path.join(root, 'channel', 'ekko.db'), '')
  const fakeBin = setupFakeCodexBin(root)
  const pipe = process.platform === 'win32'
    ? '\\\\.\\pipe\\ekko-persist-' + randomUUID()
    : path.join(root, 'persist.sock')
  const env = {
    ...process.env,
    PATH: [fakeBin, path.dirname(process.execPath), process.env.PATH || ''].join(path.delimiter)
  }

  let clientA
  let clientB
  let daemonPid
  let cliPid

  try {
    const first = await ensureDaemon(root, { pipe, clientId: 'vscode-window-1', env })
    clientA = first.client
    daemonPid = first.welcome.pid
    assert.equal(first.launched, true)

    const agent = await clientA.rpc({ type: 'new', cli: 'codex', name: 'Resident1', prompt: 'standby' })
    assert.equal(agent.name, 'Resident1')

    let seenText = ''
    clientA.on('pty.output', frame => {
      if (frame.sessionId === agent.id) seenText += stripAnsi(frame.data)
    })
    const snapA = await clientA.attach(agent.id, { cols: 110, rows: 32 })
    seenText += stripAnsi(snapA.snapshot)

    // Wait for real CLI process inside ConPTY to report its PID and reach idle state.
    cliPid = await waitFor(() => {
      const m = seenText.match(/CLI_PID:(\d+)/)
      return m ? Number(m[1]) : null
    }, 10000)
    await waitFor(async () => {
      const { members } = await clientA.rpc({ type: 'members' })
      return members.find(m => m.id === agent.id)?.state === 'idle'
    }, 10000)

    // Send a channel task right before simulating an abrupt VS Code window reload/disconnect.
    const sent = await clientA.rpc({ type: 'say', body: '@Resident1 ping-before-drop' })
    assert.deepEqual(sent.targets, ['Resident1'])

    // Wait briefly for delivery into PTY, then abruptly tear down Client A.
    await waitFor(async () => {
      const { messages } = await clientA.rpc({ type: 'history' })
      const msg = messages.find(m => m.id === sent.id)
      const status = msg?.deliveries?.[0]?.status
      return status === 'submitted' || status === 'working'
    }, 8000)

    clientA.disconnect()
    await new Promise(r => setTimeout(r, 250))

    // Both the resident daemon and the real ConPTY CLI process MUST still be alive.
    assert.doesNotThrow(() => process.kill(daemonPid, 0))
    assert.doesNotThrow(() => process.kill(cliPid, 0))

    // Thin Client B (simulating reconnected VS Code or native CLI) connects to the same daemon.
    const second = await ensureDaemon(root, { pipe, clientId: 'native-cli-2', env })
    clientB = second.client
    assert.equal(second.launched, false)
    assert.equal(second.welcome.pid, daemonPid)

    // Verify the CLI completed its work and posted back via legacy ekko.cjs while Client A was gone.
    const replyMsg = await waitFor(async () => {
      const { messages } = await clientB.rpc({ type: 'history' })
      return messages.find(m => m.body.includes('alive-after-disconnect:' + cliPid))
    }, 8000)
    assert.equal(replyMsg.author, 'Resident1')

    // Wait for headless screen in daemon to finish flushing completion frame, then reattach from Client B.
    await waitFor(async () => {
      const { members } = await clientB.rpc({ type: 'members' })
      return members.find(m => m.id === agent.id)?.state === 'idle'
    }, 8000)
    const snapB = await clientB.attach(agent.id, { cols: 120, rows: 36 })
    assert.equal(snapB.ownerId, 'native-cli-2')
    const plainSnapB = stripAnsi(snapB.snapshot)
    assert.match(plainSnapB, new RegExp('CLI_PID:' + cliPid))
    assert.match(plainSnapB, new RegExp('DONE_PID:' + cliPid))

    // Explicit daemon shutdown cleanly stops both daemon and child ConPTY process.
    await clientB.shutdown()
    await waitFor(() => {
      try {
        process.kill(daemonPid, 0)
        return false
      } catch {
        return true
      }
    }, 6000)
    await waitFor(() => {
      try {
        process.kill(cliPid, 0)
        return false
      } catch {
        return true
      }
    }, 6000)
  } finally {
    clientA?.disconnect()
    clientB?.disconnect()
    if (daemonPid) { try { process.kill(daemonPid) } catch {} }
    if (cliPid) { try { process.kill(cliPid) } catch {} }
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch {}
  }
})
