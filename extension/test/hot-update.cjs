'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { Room } = require('../room')
const { Session } = require('../session')
const { attachPanel } = require('../panel')

const wait = ms => new Promise(done => setTimeout(done, ms))
async function until(check, timeoutMs = 9000, label = 'condition') {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (check()) return
    await wait(25)
  }
  throw new Error('Timeout waiting for ' + label)
}

function readSubmissions(logFile) {
  if (!fs.existsSync(logFile)) return []
  return fs.readFileSync(logFile, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line))
}

function queryDeliveries(dbFile, messageId) {
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    return db.prepare('SELECT name, status, reason FROM channel_deliveries WHERE message = ? ORDER BY rowid').all(messageId).map(r => ({ ...r }))
  } finally {
    db.close()
  }
}

function countMessagesByBody(dbFile, body) {
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    return db.prepare('SELECT id FROM channel_messages WHERE body = ? ORDER BY id').all(body).map(r => r.id)
  } finally {
    db.close()
  }
}

function makeMockCliScript(logFile) {
  return `
const fs = require('node:fs');
const logFile = ${JSON.stringify(logFile)};
process.stdin.setRawMode(true);
let seq = 0;
let busyNow = false;
let suppressRedraw = false;
const drawPrompt = () => {
  if (suppressRedraw) return;
  if (busyNow) process.stdout.write('• Working (1s • esc to interrupt)\\r\\n');
  process.stdout.write('› Ask Codex to do anything\\r');
};
const emitSeq = () => {
  seq += 1;
  process.stdout.write('\\r\\x1b[2KSEQ:' + seq + ';\\r\\n');
  drawPrompt();
};
console.log('MOCK_PID:' + process.pid);
emitSeq();
const heartbeat = setInterval(() => { emitSeq(); }, 100);
heartbeat.unref();

let buf = '';
let inPaste = false;
let pasteBuf = '';
let rawLine = '';

function handleSubmission(kind, text) {
  fs.appendFileSync(logFile, JSON.stringify({ kind, text, ts: Date.now() }) + '\\n');
  if (text.includes('/exit')) {
    clearInterval(heartbeat);
    process.exit(0);
  }
  if (text.includes('no-busy-')) {
    suppressRedraw = true;
    emitSeq();
    return;
  }
  if (text.includes('hold-')) {
    busyNow = true;
    emitSeq();
    setTimeout(() => {
      busyNow = false;
      process.stdout.write('\\x1b[2J\\x1b[H');
      emitSeq();
    }, 280);
    return;
  }
  if (text.includes('ping-') || text.includes('dup-intent')) {
    busyNow = true;
    emitSeq();
    setTimeout(() => {
      busyNow = false;
      process.stdout.write('\\x1b[2J\\x1b[H');
      emitSeq();
    }, 260);
    return;
  }
  emitSeq();
  process.stdout.write('› Ask Codex to do anything\\r');
}

process.stdin.on('data', chunk => {
  buf += chunk.toString('utf8');
  while (buf.length > 0) {
    if (!inPaste) {
      const start = buf.indexOf('\\x1b[200~');
      if (start === 0) {
        inPaste = true;
        pasteBuf = '';
        buf = buf.slice(6);
        continue;
      }
      const nextBreak = start > 0 ? start : buf.length;
      const slice = buf.slice(0, nextBreak);
      buf = buf.slice(nextBreak);
      for (const ch of slice) {
        if (ch === '\\r') {
          const line = rawLine;
          rawLine = '';
          if (line.trim()) handleSubmission('line', line);
        } else if (ch === '\\x1b') {
          emitSeq();
          process.stdout.write('\\x1b[2J\\x1b[H› Ask Codex to do anything\\r');
        } else {
          rawLine += ch;
        }
      }
    } else {
      const end = buf.indexOf('\\x1b[201~');
      if (end < 0) {
        pasteBuf += buf;
        buf = '';
        break;
      }
      pasteBuf += buf.slice(0, end);
      buf = buf.slice(end + 6);
      if (buf.startsWith('\\r')) buf = buf.slice(1);
      const submitted = pasteBuf;
      inPaste = false;
      pasteBuf = '';
      handleSubmission('paste', submitted);
    }
  }
});
`
}

async function runRound(t, mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-hot-' + mode + '-'))
  const channelDir = path.join(dir, 'channel')
  fs.mkdirSync(channelDir, { recursive: true })
  const dbFile = path.join(channelDir, 'ekko.db')
  fs.writeFileSync(dbFile, '')
  const logFile = path.join(dir, 'submissions.jsonl')
  const script = makeMockCliScript(logFile)

  let session
  let resizeCount = 0
  let heldAck = null
  let holdNextWriteAck = false
  const observedSeqs = []
  let outputBuffer = ''

  const panel = new EventEmitter()
  const panelMessages = []
  panel.webview = {
    postMessage(msg) { panelMessages.push(msg) },
    onDidReceiveMessage(cb) { panel.on('message', cb) },
  }
  panel.onDidDispose = fn => panel.on('dispose', fn)

  let bridge
  const room = new Room(dir, (_agent, env, changed, remove) => {
    session = new Session('codex', {
      file: process.execPath,
      args: ['-e', script],
      cwd: dir,
      env: { ...process.env, ...env },
    }, changed)

    const origResize = session.resize.bind(session)
    session.resize = (cols, rows) => {
      resizeCount += 1
      return origResize(cols, rows)
    }

    const origWrite = session.write.bind(session)
    session.write = (data, ack) => {
      if (holdNextWriteAck && typeof ack === 'function') {
        holdNextWriteAck = false
        return origWrite(data, err => {
          heldAck = () => ack(err)
        })
      }
      return origWrite(data, ack)
    }

    const stripAnsi = s => s.replace(/\x1b(?:\[[0-9;?]*[a-zA-Z]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g, '')
    session.on('data', chunk => {
      outputBuffer += stripAnsi(chunk)
      let match
      let lastEnd = 0
      const re = /SEQ:(\d+);/g
      while ((match = re.exec(outputBuffer)) !== null) {
        observedSeqs.push(Number(match[1]))
        lastEnd = re.lastIndex
      }
      if (lastEnd > 0) outputBuffer = outputBuffer.slice(lastEnd)
    })
    session.once('exit', remove)
    return {
      session,
      driver: session.driver,
      detail: '',
      view: { restore() { session.embedded = false } },
      rename() {},
      show() {},
      close() { session.close() },
      dispose() { session.dispose() },
    }
  }, () => bridge?.refresh())

  bridge = attachPanel({ window: {} }, panel, room)

  t.after(async () => {
    panel.emit('dispose')
    if (session && !session.done) {
      const done = once(session, 'exit')
      session.dispose()
      await done.catch(() => {})
    }
    room.dispose()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 })
  })

  const agent = room.dispatch('human', { type: 'new', cli: 'codex', name: 'Worker', icon: 'terminal' })
  await until(() => session && session.pid && session.driver.state === 'idle', 9000, 'session idle')
  const initialPid = session.pid

  // Attach embedded terminal once to verify palette changes never emit extra resizes or keys
  await bridge.handle({ type: 'openNative', id: agent.id, cols: 96, rows: 24 })
  await wait(80)
  observedSeqs.length = 0
  outputBuffer = ''
  const resizesAfterOpen = resizeCount

  function triggerPalette(phase) {
    if (mode === 'baseline') return
    if (mode === 'success') {
      assert.equal(bridge.setPalette('accent'), true, 'success switch at ' + phase)
    } else if (mode === 'failure') {
      assert.equal(bridge.setPalette('https://untrusted.example/bad.css'), false, 'external rejected at ' + phase)
    } else if (mode === 'rollback') {
      assert.equal(bridge.setPalette('accent'), true, 'accent before rollback at ' + phase)
      assert.equal(bridge.setPalette('rollback'), true, 'rollback at ' + phase)
    }
  }

  // Track delivery status transitions observed via history.update
  const notifyLog = new Map()
  const origUpdate = room.history.update.bind(room.history)
  room.history.update = (id, targetId, status, reason = '') => {
    const list = notifyLog.get(id) || []
    list.push({ status, reason })
    notifyLog.set(id, list)
    return origUpdate(id, targetId, status, reason)
  }

  // 1. Switch while idle
  triggerPalette('idle')
  await wait(60)
  assert.equal(session.pid, initialPid)
  assert.equal(readSubmissions(logFile).length, 0)

  // 2. Normal send with delayed write-ack + switch BEFORE ack release
  holdNextWriteAck = true
  const pingBody = 'ping-' + mode
  const pingRes = room.dispatch('human', { type: 'say', body: pingBody })
  await until(() => heldAck !== null, 5000, 'held write ack')
  triggerPalette('pre-ack')
  heldAck()
  heldAck = null
  await until(() => (notifyLog.get(pingRes.id) || []).some(e => e.status === 'working'), 7000, 'ping working')
  await until(() => session.driver.state === 'idle', 7000, 'idle after ping')

  const pingSubmissions = readSubmissions(logFile).filter(s => s.text.includes(pingBody)).length
  assert.equal(countMessagesByBody(dbFile, pingBody).length, 1)
  assert.equal(pingSubmissions, 1, 'expected exactly 1 submission for ' + pingBody)

  // 3. Switch while busy
  const holdBody = 'hold-' + mode
  const holdRes = room.dispatch('human', { type: 'say', body: holdBody })
  await until(() => session.driver.state === 'busy', 7000, 'busy during hold')
  triggerPalette('busy')
  await until(() => session.driver.state === 'idle', 7000, 'idle after hold')
  const holdSubmissions = readSubmissions(logFile).filter(s => s.text.includes(holdBody)).length
  assert.equal(holdSubmissions, 1)

  // 4. Switch while under manual takeover -> zero automated submissions
  session.input('human-draft-only')
  await until(() => session.driver.state === 'manual', 4000, 'manual takeover')
  triggerPalette('manual')
  const manualBody = '@Worker blocked-manual-' + mode
  const manualRes = room.dispatch('human', { type: 'say', body: manualBody })
  await wait(80)
  const manualSubmissions = readSubmissions(logFile).filter(s => s.text.includes(manualBody)).length
  assert.equal(manualSubmissions, 0)
  assert.deepEqual(queryDeliveries(dbFile, manualRes.id), [{ name: 'Worker', status: 'failed', reason: '手动接管' }])
  session.driver.release()
  await until(() => session.driver.state === 'idle', 4000, 'idle after release')

  // 5. Two intentional sends with identical body keep two distinct message IDs & two submissions
  const dup1 = room.dispatch('human', { type: 'say', body: 'dup-intent' })
  await until(() => (notifyLog.get(dup1.id) || []).some(e => e.status === 'working'), 7000, 'dup1 working')
  await until(() => session.driver.state === 'idle', 7000, 'idle after dup1')
  const dup2 = room.dispatch('human', { type: 'say', body: 'dup-intent' })
  await until(() => (notifyLog.get(dup2.id) || []).some(e => e.status === 'working'), 7000, 'dup2 working')
  await until(() => session.driver.state === 'idle', 7000, 'idle after dup2')
  assert.notEqual(dup1.id, dup2.id)
  assert.deepEqual(countMessagesByBody(dbFile, 'dup-intent'), [dup1.id, dup2.id])
  assert.equal(readSubmissions(logFile).filter(s => s.text.includes('dup-intent')).length, 2)

  // 6. Lost confirmation after submitted -> timeout occurs without replaying input
  session.driver.timeout = 350
  const lostBody = 'no-busy-' + mode
  const lostRes = room.dispatch('human', { type: 'say', body: lostBody })
  await until(() => (notifyLog.get(lostRes.id) || []).some(e => e.status === 'submitted'), 5000, 'lost submitted')
  triggerPalette('lost-confirm')
  await wait(550)
  const lostSubmissions = readSubmissions(logFile).filter(s => s.text.includes(lostBody)).length
  assert.equal(lostSubmissions, 1, 'lost confirmation must never replay input')
  const lostDeliveries = queryDeliveries(dbFile, lostRes.id)
  assert.deepEqual(lostDeliveries, [{ name: 'Worker', status: 'submitted', reason: '' }])

  // Verify PID continuity, zero extra resizes, and contiguous output sequence numbers
  assert.equal(session.pid, initialPid)
  assert.equal(resizeCount, resizesAfterOpen, 'palette switch must not trigger terminal resize')
  assert.ok(observedSeqs.length >= 4, 'expected continuous CLI sequence output')
  for (let i = 1; i < observedSeqs.length; i++) {
    assert.equal(observedSeqs[i], observedSeqs[i - 1] + 1, 'non-contiguous CLI output sequence')
  }

  return {
    pingNotifications: notifyLog.get(pingRes.id),
    pingDeliveries: queryDeliveries(dbFile, pingRes.id),
    holdNotifications: notifyLog.get(holdRes.id),
    holdDeliveries: queryDeliveries(dbFile, holdRes.id),
    manualDeliveries: queryDeliveries(dbFile, manualRes.id),
    lostNotifications: notifyLog.get(lostRes.id),
    lostDeliveries,
  }
}

test('palette does not replay input', { skip: process.platform !== 'win32', timeout: 90000 }, async t => {
  const baseline = await runRound(t, 'baseline')
  for (const mode of ['success', 'failure', 'rollback']) {
    const result = await runRound(t, mode)
    assert.deepEqual(result, baseline, mode + ' round diverged from baseline delivery trace')
  }
})
