'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { render } = require('../view')

const EXT_DIR = path.resolve(__dirname, '..')
const EDGE_CANDIDATES = [
  process.env.EKKO_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean)

function findBrowser() {
  for (const candidate of EDGE_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error('No Chromium/Edge binary found for browser verification')
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
}

function createMockServer() {
  const routes = new Map()
  const requests = []
  let baseUrl = ''

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, baseUrl)
    if (url.pathname === '/') {
      const extension = {
        path: '/',
        with(changes) { return { ...this, ...changes } },
      }
      const webview = {
        cspSource: baseUrl,
        asWebviewUri: uri => new URL(uri.path, baseUrl).toString(),
      }
      let html = render(webview, extension)
      const nonce = html.match(/script-src 'nonce-([^']+)'/)[1]
      const shim = `<script nonce="${nonce}">
        (() => {
          const posted = [];
          let saved = null;
          window.__ekkoHost = {
            posted,
            state: () => saved,
            send(msg) { window.dispatchEvent(new MessageEvent('message', { data: msg })); },
          };
          window.acquireVsCodeApi = () => ({
            postMessage(msg) { posted.push(msg); },
            getState() { return saved; },
            setState(next) { saved = next; },
          });
        })();
      </script>`
      html = html.replace('<script nonce="', shim + '\n  <script nonce="')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(html)
      return
    }

    if (url.pathname === '/media/accent.css') {
      const rev = url.searchParams.get('rev') || ''
      requests.push(rev)
      const handler = routes.get(rev)
      if (handler) {
        routes.delete(rev)
        handler(req, res)
        return
      }
    }

    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
    const full = path.resolve(EXT_DIR, rel)
    if (!full.startsWith(EXT_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404)
      res.end('Not Found')
      return
    }
    const ext = path.extname(full).toLowerCase()
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' })
    fs.createReadStream(full).pipe(res)
  })

  return {
    routes,
    requests,
    async start() {
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
      baseUrl = `http://127.0.0.1:${server.address().port}`
      return baseUrl
    },
    close() {
      return new Promise(resolve => server.close(() => resolve()))
    },
  }
}

async function launchPage(url) {
  const browser = findBrowser()
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko-edge-'))
  const proc = spawn(browser, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1280,820',
    '--remote-debugging-port=0',
    '--user-data-dir=' + userData,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })

  let stderr = ''
  const wsBrowserUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Edge launch timeout: ' + stderr)), 12000)
    proc.once('exit', code => { clearTimeout(timer); reject(new Error('Edge exited early: ' + code)) })
    proc.stderr.on('data', chunk => {
      stderr += chunk.toString()
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (match) { clearTimeout(timer); resolve(match[1]) }
    })
  })

  const port = new URL(wsBrowserUrl).port
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const pageTarget = targets.find(t => t.type === 'page')
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })

  let seq = 0
  const pending = new Map()
  const events = new Map()
  ws.onmessage = event => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    } else if (msg.method && events.has(msg.method)) {
      for (const fn of events.get(msg.method)) fn(msg.params)
    }
  }

  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }

  function onceEvent(method, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout waiting for ' + method)), timeoutMs)
      const list = events.get(method) || []
      const handler = params => {
        clearTimeout(timer)
        events.set(method, (events.get(method) || []).filter(fn => fn !== handler))
        resolve(params)
      }
      list.push(handler)
      events.set(method, list)
    })
  }

  async function evaluate(expression) {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation error')
    }
    return res.result?.value
  }

  await send('Page.enable')
  await send('Runtime.enable')
  const loaded = onceEvent('Page.loadEventFired')
  await send('Page.navigate', { url })
  await loaded

  return {
    evaluate,
    async close() {
      try { await send('Browser.close') } catch {}
      try { ws.close() } catch {}
      await new Promise(resolve => {
        if (proc.exitCode !== null) return resolve()
        const timer = setTimeout(() => { try { proc.kill() } catch {}; resolve() }, 1500)
        proc.once('exit', () => { clearTimeout(timer); resolve() })
      })
      try { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch {}
    },
  }
}

const wait = ms => new Promise(done => setTimeout(done, ms))
async function until(check, timeoutMs = 6000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (await check()) return
    await wait(30)
  }
  throw new Error('Condition timed out')
}

function sampleState(extraMessages = []) {
  const base = Array.from({ length: 18 }, (_, i) => ({
    id: i + 1,
    stamp: '2026/12/24 16:00:' + String(i).padStart(2, '0'),
    author: i % 2 ? 'Reed' : 'Pthahnix',
    icon: i % 2 ? 'terminal' : '',
    body: '历史消息 #' + (i + 1) + ' — 用于撑开频道滚动条并验证滚动位置保持。',
    deliveries: [{ name: 'Reed', status: 'working', reason: '' }],
  }))
  return {
    type: 'state',
    project: 'ekko',
    user: 'Pthahnix',
    icons: ['terminal', 'code', 'beaker'],
    agents: [{
      id: 'reed-1', name: 'Reed', icon: 'terminal', cli: 'codex',
      model: 'default', effort: 'high', fullAccess: true, state: 'idle', detail: '',
    }],
    messages: [...base, ...extraMessages],
  }
}

test('latest palette wins', { timeout: 25000 }, async t => {
  const srv = createMockServer()
  const baseUrl = await srv.start()
  t.after(() => srv.close())

  const page = await launchPage(baseUrl + '/')
  t.after(() => page.close())

  const accentCss = fs.readFileSync(path.join(EXT_DIR, 'media', 'accent.css'), 'utf8')
  await page.evaluate(`window.__ekkoHost.send(${JSON.stringify(sampleState())})`)

  const initial = await page.evaluate(`({
    api: Boolean(window.ekkoPalette),
    activeKey: window.ekkoPalette?.state().activeKey,
    marker: getComputedStyle(document.documentElement).getPropertyValue('--ekko-palette').trim(),
    brandColor: getComputedStyle(document.querySelector('.brand')).color,
    draftRect: (() => { const r = document.getElementById('draft').getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
    termRect: (() => { const r = document.getElementById('terminal').getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
  })`)
  assert.equal(initial.api, true, 'expected window.ekkoPalette API')
  assert.equal(initial.activeKey, 'base')
  assert.equal(initial.marker, 'base')

  // 1. Race: B (rev 1) delayed, C (rev 2) fails, then B arrives late -> stay 'base'
  let releaseB
  const bArrived = new Promise(resolve => {
    srv.routes.set('1', (_req, res) => {
      resolve()
      releaseB = () => {
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(accentCss)
      }
    })
  })
  const cServed = new Promise(resolve => {
    srv.routes.set('2', (_req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
      res.end('boom')
      resolve()
    })
  })

  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 1 })`)
  await bArrived
  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 2 })`)
  await cServed
  await wait(80)
  releaseB()
  await wait(120)

  const afterRace = await page.evaluate(`({
    activeKey: window.ekkoPalette.state().activeKey,
    marker: getComputedStyle(document.documentElement).getPropertyValue('--ekko-palette').trim(),
    brandColor: getComputedStyle(document.querySelector('.brand')).color,
  })`)
  assert.equal(afterRace.activeKey, 'base')
  assert.equal(afterRace.marker, 'base')
  assert.equal(afterRace.brandColor, initial.brandColor)

  // 2. 3000ms load timeout -> stays 'base' even if response arrives afterwards
  let releaseTimeout
  const timeoutArrived = new Promise(resolve => {
    srv.routes.set('3', (_req, res) => {
      resolve()
      releaseTimeout = () => {
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(accentCss)
      }
    })
  })
  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 3 })`)
  await timeoutArrived
  await wait(3250)
  assert.equal(await page.evaluate(`window.ekkoPalette.state().activeKey`), 'base')
  releaseTimeout()
  await wait(120)
  assert.equal(await page.evaluate(`window.ekkoPalette.state().activeKey`), 'base')

  // 3. Marker mismatch -> rejected and rolled back to 'base'
  srv.routes.set('4', (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(':root { --ekko-palette: mismatch; --mint: #ff00ff; } .brand { color: #ff00ff; }')
  })
  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 4 })`)
  await wait(150)
  assert.equal(await page.evaluate(`window.ekkoPalette.state().activeKey`), 'base')
  assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('.brand')).color`), initial.brandColor)

  // 4. Dimension anomaly -> rejected and restored with identical #draft rect
  srv.routes.set('5', (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(':root { --ekko-palette: accent; --mint: #f0a868; } #draft { min-height: 160px !important; }')
  })
  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 5 })`)
  await wait(150)
  const afterAnomaly = await page.evaluate(`({
    activeKey: window.ekkoPalette.state().activeKey,
    draftRect: (() => { const r = document.getElementById('draft').getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
  })`)
  assert.equal(afterAnomaly.activeKey, 'base')
  assert.ok(Math.abs(afterAnomaly.draftRect.h - initial.draftRect.h) <= 1)

  // 5. Real accent load -> activates, changes color, keeps rects; then explicit rollback restores base
  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 6 })`)
  await until(async () => (await page.evaluate(`window.ekkoPalette.state().activeKey`)) === 'accent')
  const afterAccent = await page.evaluate(`({
    activeKey: window.ekkoPalette.state().activeKey,
    marker: getComputedStyle(document.documentElement).getPropertyValue('--ekko-palette').trim(),
    brandColor: getComputedStyle(document.querySelector('.brand')).color,
    draftRect: (() => { const r = document.getElementById('draft').getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
    termRect: (() => { const r = document.getElementById('terminal').getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
  })`)
  assert.equal(afterAccent.activeKey, 'accent')
  assert.equal(afterAccent.marker, 'accent')
  assert.notEqual(afterAccent.brandColor, initial.brandColor)
  assert.ok(Math.abs(afterAccent.draftRect.w - initial.draftRect.w) <= 1)
  assert.ok(Math.abs(afterAccent.draftRect.h - initial.draftRect.h) <= 1)
  assert.ok(Math.abs(afterAccent.termRect.w - initial.termRect.w) <= 1)
  assert.ok(Math.abs(afterAccent.termRect.h - initial.termRect.h) <= 1)

  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'rollback', revision: 7 })`)
  await until(async () => (await page.evaluate(`window.ekkoPalette.state().activeKey`)) === 'base')
  const afterRollback = await page.evaluate(`({
    activeKey: window.ekkoPalette.state().activeKey,
    marker: getComputedStyle(document.documentElement).getPropertyValue('--ekko-palette').trim(),
    brandColor: getComputedStyle(document.querySelector('.brand')).color,
  })`)
  assert.equal(afterRollback.activeKey, 'base')
  assert.equal(afterRollback.marker, 'base')
  assert.equal(afterRollback.brandColor, initial.brandColor)

  // 6. Post-dispose callback cannot activate a pending candidate
  let releaseAfterDispose
  const disposeReqArrived = new Promise(resolve => {
    srv.routes.set('8', (_req, res) => {
      resolve()
      releaseAfterDispose = () => {
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(accentCss)
      }
    })
  })
  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 8 })`)
  await disposeReqArrived
  await page.evaluate(`window.ekkoPalette.dispose()`)
  releaseAfterDispose()
  await wait(120)
  assert.equal(await page.evaluate(`window.ekkoPalette.state().activeKey`), 'base')
  assert.equal(await page.evaluate(`window.__ekkoHost.posted.filter(m => m.type === 'say').length`), 0)
})

test('preserve composed text', { timeout: 20000 }, async t => {
  const srv = createMockServer()
  const baseUrl = await srv.start()
  t.after(() => srv.close())

  const page = await launchPage(baseUrl + '/')
  t.after(() => page.close())

  const initialState = sampleState()
  await page.evaluate(`window.__ekkoHost.send(${JSON.stringify(initialState)})`)

  // 1. IME composition deferral: keys stay ['base', 'base', 'accent'] with 0 submits
  const rev1Served = new Promise(resolve => {
    const accentCss = fs.readFileSync(path.join(EXT_DIR, 'media', 'accent.css'), 'utf8')
    srv.routes.set('1', (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(accentCss)
      resolve()
    })
  })
  const keys = []
  keys.push(await page.evaluate(`(() => {
    const draft = document.getElementById('draft')
    window.__draftRef = draft
    draft.focus()
    draft.dispatchEvent(new CompositionEvent('compositionstart', { data: 'ni' }))
    return window.ekkoPalette.state().activeKey
  })()`))

  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 1 })`)
  await rev1Served
  await wait(120)
  keys.push(await page.evaluate(`window.ekkoPalette.state().activeKey`))

  await page.evaluate(`(() => {
    const draft = document.getElementById('draft')
    draft.dispatchEvent(new CompositionEvent('compositionend', { data: '你好' }))
  })()`)
  await until(async () => (await page.evaluate(`window.ekkoPalette.state().activeKey`)) === 'accent')
  keys.push(await page.evaluate(`window.ekkoPalette.state().activeKey`))

  assert.deepEqual(keys, ['base', 'base', 'accent'])
  assert.equal(await page.evaluate(`window.__ekkoHost.posted.filter(m => m.type === 'say').length`), 0)

  // 2. Send 甲, delay its confirmation, write 乙 with attachment path + backward selection + scroll, switch palette, then ack 甲
  const draftBeta = '乙 "D:\\demo\\notes.txt" 保持草稿'
  await page.evaluate(`(() => {
    const draft = document.getElementById('draft')
    const feed = document.getElementById('feed')
    draft.value = '甲-第一条消息'
    draft.dispatchEvent(new Event('input'))
    document.getElementById('go').click()
    draft.value = ${JSON.stringify(draftBeta)}
    draft.dispatchEvent(new Event('input'))
    draft.focus()
    draft.setSelectionRange(2, 16, 'backward')
    feed.scrollTop = 48
  })()`)

  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'base', revision: 2 })`)
  await until(async () => (await page.evaluate(`window.ekkoPalette.state().activeKey`)) === 'base')
  await page.evaluate(`window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 3 })`)
  await until(async () => (await page.evaluate(`window.ekkoPalette.state().activeKey`)) === 'accent')

  const confirmedState = sampleState([{
    id: 19,
    stamp: '2026/12/24 16:05:00',
    author: 'Pthahnix',
    icon: '',
    body: '甲-第一条消息',
    deliveries: [{ name: 'Reed', status: 'working', reason: '' }],
  }])
  await page.evaluate(`window.__ekkoHost.send(${JSON.stringify(confirmedState)})`)
  await wait(80)

  const check = await page.evaluate(`(() => {
    const draft = document.getElementById('draft')
    const feed = document.getElementById('feed')
    return {
      sameNode: draft === window.__draftRef,
      focused: document.activeElement === draft,
      value: draft.value,
      start: draft.selectionStart,
      end: draft.selectionEnd,
      direction: draft.selectionDirection,
      scrollTop: feed.scrollTop,
      sayCount: window.__ekkoHost.posted.filter(m => m.type === 'say').length,
      activeKey: window.ekkoPalette.state().activeKey,
    }
  })()`)

  assert.equal(check.sameNode, true)
  assert.equal(check.focused, true)
  assert.equal(check.value, draftBeta)
  assert.equal(check.start, 2)
  assert.equal(check.end, 16)
  assert.equal(check.direction, 'backward')
  assert.ok(Math.abs(check.scrollTop - 48) <= 2, 'expected scrollTop preserved, got ' + check.scrollTop)
  assert.equal(check.sayCount, 1)
  assert.equal(check.activeKey, 'accent')
})
