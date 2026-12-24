'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { render } = require('../view')

const edge = process.env.EKKO_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'

// Exercise the production renderer with just the pending view and chat integration seams.
function fixture(dir) {
  const root = resolve(__dirname, '..')
  const url = path => pathToFileURL(path).href
  const media = name => url(join(root, 'media', name))
  const attachments = join(dir, 'channel', 'attachments')
  mkdirSync(attachments, { recursive: true })
  writeFileSync(join(attachments, '图 1.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'))
  const chat = readFileSync(join(root, 'media/chat.js'), 'utf8')
  const mount = 'EkkoDiscordian.mount({ rows, post, attachmentBase: ' + JSON.stringify(url(attachments)) + ' })'
  writeFileSync(join(dir, 'fixture.js'), chat.replace("post({ type: 'ready' })", mount + "\n  post({ type: 'ready' })"))
  const html = render({ cspSource: "'self'", asWebviewUri: uri => url(uri.path) },
    { path: root.replaceAll('\\', '/'), with: changes => changes })
    .replace(/^.*(?:node_modules|media\/native\.js).*$/gm, '')
    .replace("style-src-elem 'self' 'unsafe-inline'", "img-src 'self'")
    .replace('</head>', '<link rel="stylesheet" href="' + media('discordian.css') + '"></head>')
    .replace(/(<script nonce="[^"]+" src=")[^"]+\/media\/chat.js("><\/script>)/, (_, start, end) =>
      [media('quick-switcher.js'), media('message-polish.js'), url(join(dir, 'fixture.js'))]
        .map(src => start + src + end).join('\n'))
  writeFileSync(join(dir, 'index.html'), html)
  return url(join(dir, 'index.html'))
}

async function openPage(t, errors) {
  const dir = mkdtempSync(join(tmpdir(), 'ekko-discordian-'))
  const browser = spawn(edge, ['--headless', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-port=0', '--allow-file-access-from-files', '--user-data-dir=' + join(dir, 'profile'), 'about:blank'],
  { windowsHide: true })
  let ws
  t.after(async () => {
    ws?.close()
    if (browser.pid && browser.exitCode === null) {
      browser.kill()
      await once(browser, 'exit')
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  })
  const port = await new Promise((resolve, reject) => {
    browser.once('error', reject)
    browser.once('exit', () => reject(Error('Edge exited before opening DevTools')))
    browser.stderr.on('data', data => {
      const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(data)
      if (match) resolve(match[1])
    })
  })
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
  ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl)
  await once(ws, 'open')
  let id = 0
  const pending = new Map()
  const loaded = Promise.withResolvers()
  ws.onmessage = event => {
    const msg = JSON.parse(event.data)
    const { method, params } = msg
    if (method === 'Page.loadEventFired') loaded.resolve()
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description)
    if (method === 'Runtime.consoleAPICalled') errors.push(params.args.map(a => a.value))
    if (method === 'Log.entryAdded' && ['warning', 'error'].includes(params.entry.level)) errors.push(params.entry.text)
    if (!msg.id) return
    const task = pending.get(msg.id)
    if (msg.error) task.reject(Error(msg.error.message))
    else task.resolve(msg.result)
    pending.delete(msg.id)
  }
  function call(method, params = {}) {
    const task = Promise.withResolvers()
    pending.set(++id, task)
    ws.send(JSON.stringify({ method, params, id }))
    return task.promise
  }
  async function run(expression) {
    const reply = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception.description)
    return reply.result.value
  }
  for (const domain of ['Page', 'Runtime', 'Log']) await call(domain + '.enable')
  await call('Page.addScriptToEvaluateOnNewDocument', { source: [
    'window.sent = []; window.violations = []; window.$ = s => document.querySelector(s)',
    'window.acquireVsCodeApi = () => ({postMessage: m => sent.push(m), getState: () => ({}), setState() {}})',
    'addEventListener("securitypolicyviolation", e => violations.push(e.violatedDirective))',
  ].join('\n') })
  await call('Page.navigate', { url: fixture(dir) })
  await loaded.promise
  const host = data => run("void dispatchEvent(new MessageEvent('message', {data:" + JSON.stringify(data) + '}))')
  const key = (key, modifiers = 0) => call('Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers,
    windowsVirtualKeyCode: { k: 75, ArrowUp: 38, ArrowDown: 40, Escape: 27, Enter: 13 }[key] })
  return { run, host, key, type: text => call('Input.insertText', { text }) }
}

test('Edge covers switching, guarded commands, replies, folding, local PNG and theme changes under CSP',
  { timeout: 60000 }, async t => {
    const errors = []
    const { run, key, type, host } = await openPage(t, errors)
    assert.deepEqual(errors, [])
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'ready' }])
    const long = 'a\nb\nc\nd\ne\nf'
    const room = {
      type: 'state', user: 'Owner', icons: ['code'], project: 'D:\\my project',
      agents: ['Vega', 'Reed'].map(name => ({ name, id: name, cli: 'codex', state: 'idle', icon: 'code' })),
      messages: [
        { id: 10, body: long }, { id: 11, body: long, author: 'Owner' },
        { id: 12, body: '> #10 Vega\n<img src=x>' },
        { id: 13, body: long + '\n"D:\\my project\\channel\\attachments\\图 1.png" channel/attachments/../bad.png' },
        { id: 14, body: long, deliveries: [{ name: 'Reed', status: 'failed' }] },
      ].map(message => ({ author: 'Vega', icon: 'code', stamp: '2026/12/24 11:00:00', deliveries: [], ...message })),
    }
    await host(room)
    await type('untouched')
    await run('$("#draft").setSelectionRange(1, 4)')
    await run('$("#draft").dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,ctrlKey:true,key:"k",isComposing:true}))')
    assert.equal(await run('!!$("dialog[open]")'), false)
    await key('k', 2)
    await key('ArrowDown')
    await key('ArrowUp')
    await key('ArrowDown')
    await key('Enter')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'term', id: 'Reed' }])
    async function select(query) {
      await key('k', 2)
      await type(query)
      await key('Enter')
    }
    assert.deepEqual(await run('[$("#draft").selectionStart,$("#draft").selectionEnd]'), [1, 4])
    await select('vg')
    await select('/export')
    await select('/close --all')
    await key('Escape')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'term', id: 'Vega' }, { type: 'export' }])
    await select('/close --all')
    await run('$("dialog[open] .primary").click()')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'closeAll' }])
    await key('k', 2)
    await key('Escape')
    assert.deepEqual(await run('[document.activeElement.id,$("#draft").value,$("#draft").selectionStart,$("#draft").selectionEnd]'),
      ['draft', 'untouched', 1, 4])
    await select('#12')
    assert.equal(await run('$(".ekko-jump").dataset.id'), '12')
    assert.equal(await run('document.querySelectorAll(".ekko-fold").length'), 1)
    await run('$(".ekko-fold").click()')
    assert.equal(await run('$(".ekko-fold").getAttribute("aria-expanded")'), 'true')
    await run('$(".ekko-fold").click()')
    assert.equal(await run('$(".ekko-fold").getAttribute("aria-expanded")'), 'false')
    await run('$(".ekko-quote").click()')
    assert.equal(await run('$(".ekko-jump").dataset.id'), '10')
    assert.equal(await run('$(".ekko-jump p").textContent'), long)
    await host({ ...room, messages: [{ ...room.messages[0], deliveries: room.messages[4].deliveries }] })
    assert.equal(await run('!!$(".ekko-fold, .ekko-folded")'), false)
    assert.equal(await run('document.querySelectorAll("#log img").length'), 1)
    await run('$(".ekko-thumbnail img").decode()')
    await run('$(".ekko-thumbnail").click()')
    assert.equal(await run('$("dialog[open] img").naturalWidth || $("dialog[open] img").decode().then(() => $("dialog[open] img").naturalWidth)'), 1)
    await key('Escape')
    assert.equal(await run('!!$("dialog[open]")'), false)
    await host({ type: 'themeTokens', variables: { '--ekko-hl-quote': '#123' } })
    assert.equal(await run('getComputedStyle($(".hl-quote")).color'), 'rgb(17, 34, 51)')
    await host({ type: 'themeTokens', variables: {} })
    assert.equal(await run('document.documentElement.style.getPropertyValue("--ekko-hl-quote")'), '')
    await host({ type: 'history', messages: [{ ...room.messages[1], id: 8, replyTo: 6 }] })
    await host({ type: 'history', messages: [{ ...room.messages[0], id: 6, body: 'early decision' }] })
    assert.match(await run('$(".ekko-quote").textContent'), /#6.*early decision/)
    await run('$(".ekko-quote").click()')
    assert.equal(await run('$(".ekko-jump").dataset.id'), '6')
    for (const [theme, bg, fg] of [
      ['dark', '#161616', '#ffffff'], ['light', '#ffffff', '#111111'],
      ['high-contrast', '#000000', '#ffffff'], ['high-contrast-light', '#ffffff', '#000000'],
    ]) {
      await run('document.body.className = "vscode-' + theme + '";' +
        'document.documentElement.style.setProperty("--vscode-editor-background", "' + bg + '");' +
        'document.documentElement.style.setProperty("--vscode-editor-foreground", "' + fg + '")')
      assert.equal(await run('getComputedStyle($(".hl-quote")).color !== getComputedStyle(document.body).backgroundColor'), true)
      assert.equal(await run(`(() => {
        const quote = $(".ekko-quote")
        const range = document.createRange()
        range.selectNodeContents(quote.firstChild)
        const id = range.getBoundingClientRect()
        const box = quote.getBoundingClientRect()
        return getComputedStyle(quote).whiteSpace === 'nowrap' && id.width > 0 &&
          id.left >= box.left && id.left - box.left < 20 && id.right <= box.right
      })()`), true)
    }
    assert.deepEqual(await run('violations'), [])
    assert.deepEqual(errors, [])
  })
