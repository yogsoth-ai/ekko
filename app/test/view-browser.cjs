// Run with node --test test/view-browser.cjs. EKKO_BROWSER can point to another Chromium build.
'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { existsSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { render } = require('../view')

const browser = process.env.EKKO_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'

async function page(t, renderPage = render) {
  const dir = mkdtempSync(join(tmpdir(), 'ekko-view-'))
  const html = renderPage({
    cspSource: "'self'",
    asWebviewUri: uri => pathToFileURL(uri.path),
  }, {
    path: resolve(__dirname, '..').replaceAll('\\', '/'),
    with: changes => changes,
  })
  const file = join(dir, 'view.html')
  writeFileSync(file, html)
  const edge = spawn(browser, [
    '--headless', '--no-first-run', '--disable-background-networking', '--allow-file-access-from-files',
    '--remote-debugging-port=0', '--user-data-dir=' + join(dir, 'profile'), 'about:blank',
  ], { windowsHide: true })
  let socket
  t.after(async () => {
    socket?.close()
    if (edge.exitCode == null) {
      edge.kill()
      await once(edge, 'exit')
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  })
  const port = await new Promise((resolve, reject) => {
    edge.stderr.on('data', data => {
      const match = String(data).match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)
      if (match) resolve(match[1])
    })
    edge.once('error', reject)
    edge.once('exit', () => reject(Error('Browser exited during startup')))
  })
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl)
  await once(socket, 'open')
  let id = 0
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const ticket = ++id
      function receive(event) {
        const message = JSON.parse(event.data)
        if (message.id !== ticket) return
        socket.removeEventListener('message', receive)
        if (message.error) reject(Error(message.error.message))
        else resolve(message.result)
      }
      socket.addEventListener('message', receive)
      socket.send(JSON.stringify({ id: ticket, method, params }))
    })
  }
  async function run(expression) {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception.description)
    return result.result.value
  }
  await call('Page.enable')
  await call('Page.addScriptToEvaluateOnNewDocument', { source: [
    'window.sent = []; window.composerStates = []; window.errors = [];',
    'window.acquireVsCodeApi = () => ({ postMessage: m => (m.type === "composerState" ? composerStates : sent).push(m), getState: () => window.saved, setState: s => window.saved = s });',
    'window.addEventListener("error", e => errors.push(e.message));',
    'window.addEventListener("securitypolicyviolation", e => errors.push(e.violatedDirective));',
    'window.findElement = selector => document.querySelector(selector);',
  ].join('\n') })
  const loaded = new Promise(resolve => socket.addEventListener('message', event => {
    if (JSON.parse(event.data).method === 'Page.loadEventFired') resolve()
  }))
  await call('Page.navigate', { url: pathToFileURL(file).href })
  await loaded
  const host = data => run("void dispatchEvent(new MessageEvent('message', {data:" + JSON.stringify(data) + '}))')
  return { run, call, host }
}

test('live channel shows one multicast and separate replies without interpreting message HTML',
  { skip: !existsSync(browser), timeout: 30000 }, async t => {
    const { run, host, call } = await page(t, require('../live').render)
    assert.deepEqual(await run('sent'), [{ type: 'ready' }])
    const agents = ['Codex · 1111aaaa', 'Claude · 2222bbbb', 'Pi · 3333cccc'].map((name, i) => ({ id: 'a' + i, name }))
    const [codex, claude, pi] = agents.map(a => a.name)
    const first = { id: 'm1', stamp: Date.now(), author: codex, to: [claude, pi], body: '<img src=x onerror=evil()>\n你好' }
    const reply = { id: 'm2', stamp: Date.now(), author: pi, to: [codex], body: '收到 & <script>evil()</script>' }
    const send = messages => host({ type: 'state', project: 'ekko', agents, messages })
    await send([])
    assert.equal(await run('findElement("#empty").hidden'), false)
    await send([first])
    assert.equal(await run('findElement("#log").children.length'), 1)
    await send([first, reply])
    await send([first, reply])
    assert.equal(await run('findElement("#empty").hidden'), true)
    const mentions = await run(`[...document.querySelectorAll('#log > *')].map(el =>
      [...el.querySelectorAll('.mention')].map(m => m.textContent))`)
    assert.deepEqual(mentions, [['@' + claude, '@' + pi], ['@' + codex]])
    const roster = await run('findElement("#roster").textContent')
    for (const agent of agents) assert.ok(roster.includes(agent.name))
    agents[1].outbound = 'Needs a native inbox'
    await send([first, reply])
    assert.equal(await run('findElement("#roster .row:nth-child(2) small").textContent'), '仅发起')
    assert.equal(await run('findElement("#roster .row:nth-child(2)").title'), 'a1\nNeeds a native inbox')
    delete agents[1].outbound
    await send([first, reply])
    assert.equal(await run('findElement("#roster small")'), null)
    const rows = await run('[...document.querySelectorAll("#log article")].map(el => el.textContent)')
    for (const [i, m] of [first, reply].entries()) assert.ok(rows[i].includes(m.author) && rows[i].includes(m.body))
    assert.equal(await run('!!findElement("#log img, #log script, #log textarea, #log button")'), false)
    await call('Emulation.setDeviceMetricsOverride', { width: 360, height: 520, deviceScaleFactor: 1, mobile: false })
    await send([first, reply, { ...first, id: 'm3', body: 'w'.repeat(500) }])
    assert.equal(await run('document.body.scrollWidth <= innerWidth && findElement("#feed").scrollWidth <= innerWidth'), true)
    const many = Array.from({ length: 25 }, (_, i) => ({ ...first, id: String(i) }))
    await send(many)
    const bottom = 'findElement("#feed").scrollHeight - findElement("#feed").clientHeight'
    assert.equal(await run('findElement("#feed").scrollTop'), await run(bottom))
    await run('findElement("#feed").scrollTop = 45')
    await send([...many, reply])
    assert.equal(await run('findElement("#feed").scrollTop'), 45)
    assert.deepEqual(await run('errors'), [])
  })

test('the user label is editable, preserves drafts and never becomes an agent identity',
  { skip: !existsSync(browser), timeout: 30000 }, async t => {
    const { run, host, call } = await page(t, require('../live').render)
    const agent = { id: 'a1', name: 'Claude · 2222bbbb' }
    const state = (username, messages = []) => host({ type: 'state', project: 'ekko', username, agents: [agent], messages })
    await state()
    assert.equal(await run('findElement("#username").textContent'), 'user')
    await run('findElement("#draft").focus()')
    await call('Input.insertText', { text: '这是一条草稿' })
    await run('findElement("#rename").click()')
    assert.deepEqual(await run('sent.at(-1)'), { type: 'rename' })
    const user = { id: 'm1', stamp: Date.now(), author: 'Claude', mine: true, to: [agent.name], body: '你好' }
    const reply = { id: 'm2', stamp: Date.now(), author: agent.name, toUser: true, to: ['Claude'], body: '收到' }
    await state('Claude', [user, reply])
    assert.equal(await run('findElement("#username").textContent'), 'Claude')
    assert.equal(await run('findElement(".me b").textContent'), 'Claude')
    assert.equal(await run('findElement(".me .badge").textContent'), '')
    assert.equal(await run('findElement(".mention.tint-3").textContent'), '@Claude')
    await state('user', [user, reply])
    assert.equal(await run('findElement(".me b").textContent'), 'Claude')
    assert.equal(await run('findElement("#draft").value'), '这是一条草稿')
    assert.equal(await run('findElement("#hint").textContent'), '广播 · 1 人')
    assert.deepEqual(await run('errors'), [])
  })

test('live composer previews Markdown, protects IME, and sends only the displayed audience',
  { skip: !existsSync(browser), timeout: 30000 }, async t => {
    const { run, host, call } = await page(t, require('../live').render)
    const agents = ['Codex · 1111aaaa', 'Claude · 2222bbbb', 'Pi · 3333cccc'].map((name, i) => ({ id: 'a' + i, name }))
    const state = () => host({ type: 'state', project: 'ekko', agents, messages: [] })
    await state()
    assert.equal(await run('document.activeElement === findElement("#draft")'), false)
    await run('findElement("#draft").focus()')
    const enter = async (modifiers = 0) => {
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers, text: '\r' })
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers })
    }
    const type = text => call('Input.insertText', { text })
    const value = () => run('findElement("#draft").value')
    const body = '# 求救\n```js\nconst flag = "@Claude"\n```'
    await type(body)
    assert.equal(await run('findElement("#draftHighlight .hl-keyword").textContent'), 'const')
    assert.ok(await run('!!findElement("#draftHighlight .hl-heading")'))
    await enter()
    assert.equal(await value(), body + '\n')
    await run('findElement("#draft").dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",ctrlKey:true,isComposing:true,bubbles:true}))')
    assert.equal(await run('sent.length'), 1)
    await enter(2)
    assert.deepEqual(await run('sent.at(-1)'), { type: 'send', text: body + '\n', to: ['a0', 'a1', 'a2'] })
    await host({ type: 'accepted' })
    assert.equal(await value(), '')
    await type('@')
    assert.equal(await run('findElement("#picker").hidden'), false)
    await run('findElement("#picker button:nth-child(2)").click()')
    await run('findElement("#roster .row:nth-child(3) button").click()')
    await type('救生艇在哪？')
    const direct = await value()
    assert.ok(direct.includes('@Claude·2222bbbb') && direct.includes('@Pi·3333cccc'))
    await enter(2)
    assert.deepEqual(await run('sent.at(-1)'), { type: 'send', text: direct, to: ['a1', 'a2'] })
    await host({ type: 'rejected', error: '成员已变化' })
    assert.equal(await value(), direct)
    agents.pop()
    await state()
    await enter(2)
    assert.equal(await run('sent.length'), 3)
    assert.equal(await run('findElement("#go").disabled'), true)
    assert.deepEqual(await run('errors'), [])
  })

const room = {
  type: 'state', project: 'benchmark', user: 'Pthahnix',
  icons: ['terminal', 'beaker', 'database', 'code'],
  agents: [
    { id: 'a', name: 'Reed', icon: 'database', cli: 'gemini', state: 'manual', model: 'auto', effort: '不支持' },
    { id: 'b', name: 'Vega', icon: 'beaker', cli: 'codex', state: 'busy', model: 'custom', effort: 'high' },
    { id: 'c', name: 'Kiln', icon: 'code', cli: 'claude', state: 'idle', model: 'auto', effort: 'high' },
  ],
  messages: [
    { id: 11, stamp: '2026/12/23 14:03:08', author: 'OldName', icon: 'code', body: '@Reed @Vega\n<img onerror=evil()>', deliveries: [
      { name: 'Reed', status: 'manual' }, { name: 'Vega', status: 'failed', reason: '打断超时' },
    ] },
    { id: 12, stamp: '2026/12/23 14:04:35', author: 'Pthahnix', body: '继续复核', deliveries: [{ name: 'Kiln', status: 'submitted' }] },
  ],
}

if (process.env.EKKO_PREVIEW) test('render the project channel with sample benchmark data',async t=>{
  const {run,call,host}=await page(t)
  await call('Emulation.setDeviceMetricsOverride',{width:1250,height:850,deviceScaleFactor:1,mobile:false})
  const post=(id,time,author,body,...names)=>({
    id, stamp:'2026/12/23 '+time, author, body, icon:room.agents.find(a=>a.name===author)?.icon||'',
    deliveries:names.map(name=>({name,status:name==='Pthahnix'?'delivered':'working'}))
  })
  await host({...room, project:'llm-eval · 演示数据',
    agents:room.agents.map((a,i)=>({...a,model:['auto','default','opus'][i],effort:i?'high':'auto'})),
    messages:[
      post(1,'14:02:11','Pthahnix','@Vega 复核长上下文评测。固定 checkpoint 2400 和 seed 17，查清分数突增的原因。','Vega'),
      post(2,'14:03:08','Vega','@Reed 对齐 train 和 eval 的文档 ID，检查分片前的去重结果。\n@Kiln 保留原始 logits，按有效 token 数复算 8k 和 32k 两组 NLL。','Reed','Kiln'),
      post(3,'14:06:52','Reed','@Vega 发现 37/1024 条评测样本与训练集同源，全部落在 32k 桶。\n已写入 eval/exclude.jsonl，按 parent_doc_id 过滤后剩 987 条。','Vega'),
      post(4,'14:09:14','Kiln','@Pthahnix 固定同一批 logits，剔除重叠样本后 32k 桶 NLL 从 2.08 回升至 2.31，8k 桶保持 2.12。\n建议暂停扩大训练，先用干净清单重跑基线。','Pthahnix')
    ]})
  await run('const draft=findElement("#draft");draft.focus();draft.value="@Vega @Kiln 按相同清单复跑基线，保留分桶结果。";draft.dispatchEvent(new Event("input"))')
  await run('document.fonts.ready.then(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))')
  assert.deepEqual(await run('errors'),[])
  const {data}=await call('Page.captureScreenshot',{format:'png'})
  writeFileSync(process.env.EKKO_PREVIEW,Buffer.from(data,'base64'))
})

test('project channel in Chromium', { skip: !existsSync(browser), timeout: 30000 }, async t => {
  const { run, call, host } = await page(t)
  const click = selector => run('findElement(' + JSON.stringify(selector) + ').click()')
  const draft = value => run('document.querySelector("#draft").focus(); document.querySelector("#draft").value = ' +
    JSON.stringify(value) + '; document.querySelector("#draft").dispatchEvent(new Event("input"))')
  const key = (key, options) => run('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", ' +
    JSON.stringify({ key, cancelable: true, bubbles: true, ...options }) + '))')
  assert.deepEqual(await run('errors'), [])
  assert.deepEqual(await run('sent.splice(0)'), [{ type: 'ready' }])
  await host(room)
  await t.test('shows frozen names, literal text and receipts for every recipient', async () => {
    assert.equal(await run('document.querySelectorAll("article").length'), 2)
    assert.equal(await run('findElement("article p").textContent'), room.messages[0].body)
    assert.equal(await run('!!findElement("article img")'), false)
    assert.equal(await run('findElement("article .metadata").textContent'), '2026/12/23 14:03:08OldName')
    assert.equal(await run('findElement("article .metadata i").classList.contains("codicon-code")'), true)
    assert.match(await run('findElement("article .receipts").textContent'), /Reed.*手动接管.*未投递.*Vega.*未投递.*打断超时/)
    assert.equal(await run('findElement("article.me .metadata").textContent'), 'Pthahnix2026/12/23 14:04:35')
    assert.equal(await run('!!findElement("article.me .metadata i")'), false)
    assert.equal(await run('findElement("article.me p").getBoundingClientRect().right === findElement("article.me").getBoundingClientRect().right'), true)
    assert.equal(await run('document.fonts.load("16px codicon").then(fonts => fonts.length > 0)'), true)
  })
  await t.test('roster targets original and embedded terminals, handback is explicit', async () => {
    await run('window.addEventListener("ekko-open", event => window.opened = event.detail)')
    await run('findElement("#roster button").click()')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'term', id: 'a' }])
    await run('findElement("#roster [aria-label*=内嵌终端]").click()')
    assert.deepEqual(await run('opened'), { id: 'a' })
    const [open] = await run('sent.splice(0)')
    assert.equal(open?.type, 'openNative')
    assert.equal(open.id, 'a')
    assert.ok(open.cols > 15 && open.rows > 5)
    await host({ type: 'nativeSnapshot', id: 'a', data: 'tty-one\r\n' })
    await host({ type: 'nativeOutput', id: 'a', data: '\x1b[?2004h' })
    await host({ type: 'nativeOutput', id: 'a', data: 'tool-only-output' })
    await run('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
    assert.match(await run('findElement("#terminal").textContent'), /tty-one.*tool-only-output/s)
    assert.doesNotMatch(await run('findElement("#log").textContent'), /tool-only-output/)
    await call('Input.dispatchKeyEvent', {type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'nativeInput', id: 'a', data: '\t' }])
    const nativeCtrlV = () => run('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"v",code:"KeyV",keyCode:86,ctrlKey:true,bubbles:true,cancelable:true}))')
    assert.equal(await nativeCtrlV(),true)
    assert.deepEqual(await run('sent.splice(0)'),[])
    await run('const pastedText = new DataTransfer();pastedText.setData("text/plain","first\\nsecond");document.activeElement.dispatchEvent(new ClipboardEvent("paste",{clipboardData:pastedText,bubbles:true,cancelable:true}))')
    assert.deepEqual(await run('sent.splice(0)'),[{type:'nativeInput',id:'a',data:'\x1b[200~first\rsecond\x1b[201~'}])
    await click('#roster [aria-label="打开 Vega 的内嵌终端"]')
    assert.equal(await run('sent.splice(0).at(-1).id'), 'b')
    await host({type:'nativeSnapshot',id:'b',data:'tty-two'})
    await host({type:'nativeOutput',id:'a',data:'stale'})
    await host({type:'nativeClosed',id:'a'})
    await run('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
    assert.match(await run('findElement("#terminal").textContent'), /tty-two/)
    assert.doesNotMatch(await run('findElement("#terminal").textContent'), /tty-one|stale/)
    await click('#hideNative')
    assert.deepEqual(await run('sent.splice(0)'), [{type:'hideNative',id:'b'}])
    assert.equal(await run('document.activeElement.id'), 'draft')
    assert.deepEqual(await run('errors'), [])
    assert.match(await run('findElement("#roster").textContent'), /Reed.*Gemini.*手动接管.*Vega.*Codex.*工作中.*Kiln.*Claude.*空闲/)
    assert.equal(await run('document.querySelectorAll("#roster [aria-label*=交还]").length'), 1)
    await run('findElement("#roster [aria-label*=交还]").click()')
    assert.deepEqual(await run('sent'), [])
    assert.match(await run('findElement("dialog[open]").innerText'), /清空/)
    await run('findElement("dialog[open] [type=submit]").click()')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'release', id: 'a' }])
    assert.equal(await run('!!findElement("button#access, #access[aria-pressed]")'), false)
    assert.match(await run('findElement("#access").innerText'), /最高权限/)
    assert.match(await run('findElement("#roster").innerText'), /Gemini.*YOLO.*Codex.*YOLO.*Claude.*最高权限/s)
  })
  await t.test('multiline send defaults to Ctrl+Enter, toggles to Enter, recovers drafts and handles IME', async () => {
    const body = '第一行\n第二行'
    await draft(body)
    assert.equal(await key('Enter', { isComposing: true }), true)
    assert.equal(await key('Enter', { ctrlKey: true, isComposing: true }), true)
    assert.equal(await key('Enter'), true)
    assert.deepEqual(await run('sent'), [])
    await key('Enter', { ctrlKey: true })
    await key('Enter', { ctrlKey: true })
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'say', body }])
    await host(room)
    await host({ type: 'error', message: '未知收件人' })
    assert.equal(await run('findElement("#draft").value'), body)
    assert.match(await run('findElement("[role=alert]").textContent'), /未知收件人/)
    await click('#go')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'say', body }])
    await host({ ...room, messages: [...room.messages, { ...room.messages[1], id: 13, body }] })
    assert.equal(await run('findElement("#draft").value'), '')
    await draft('半截草稿')
    await key('ArrowUp')
    assert.equal(await run('findElement("#draft").value'), body)
    await key('ArrowDown')
    assert.equal(await run('findElement("#draft").value'), '半截草稿')
    assert.equal(await run('saved.draft'), '半截草稿')
  })

  await t.test('shows public routing for email addresses and code samples', async () => {
    for (const text of ['联系 name@example.com', '`@Vega`', '~~~\n@Vega\n~~~']) {
      await draft(text)
      assert.match(await run('findElement("#hint").innerText'), /最多唤醒 1 位/)
    }
    await draft('@Vega @Vega @Reed 复核')
    assert.match(await run('findElement("#hint").innerText'), /定向 · 2 位/)
    await draft('~~~sample~~~\n@Vega "D:\\work\\@Reed"')
    assert.match(await run('findElement("#hint").innerText'), /定向 · 1 位/)
    for (const text of ['＠Reed 复核', '@unknown 复核']) {
      await draft(text)
      assert.match(await run('findElement("#hint").innerText'), /核对/)
    }
  })
  await t.test('selects recipients with arrows, Tab and roster without dropping surrounding text', async () => {
    await draft('@')
    await key('ArrowDown')
    await key('Tab')
    assert.equal(await run('findElement("#draft").value'), '@Vega ')
    await click('#at')
    await key('Enter')
    assert.equal(await run('findElement("#draft").value'), '@Vega @Reed ')
    await draft('请 @Ki 复核结果')
    await run('findElement("#draft").setSelectionRange(5, 5); findElement("#draft").dispatchEvent(new Event("input"))')
    await key('Tab')
    assert.equal(await run('findElement("#draft").value'), '请 @Kiln 复核结果')
    await draft('再试一次')
    await click('#roster [aria-label="@Reed"]')
    assert.equal(await run('findElement("#draft").value'), '再试一次 @Reed ')
    await draft('@Kiln @Reed 复核')
    await key('Enter', { ctrlKey: true })
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'say', body: '@Kiln @Reed 复核' }])
    await host({ ...room, messages: [...room.messages, { ...room.messages[1], id: 14, body: '@Kiln @Reed 复核' }] })
  })
  await t.test('creates an independent CLI, edits identity, opens and confirms close by ID', async () => {
    await host(room)
    await draft('/')
    assert.match(await run('findElement("#picker").textContent'), /\/new.*\/close.*\/edit.*\/term/)
    await key('Enter')
    assert.equal(await run('findElement("#panel").open'), true)
    for (const [cli,mode] of [['codex',/YOLO/],['gemini',/YOLO/],['claude',/最高权限/]]) {
      await run('findElement("#cli").value = "' + cli + '"; findElement("#cli").dispatchEvent(new Event("change"))')
      assert.match(await run('findElement("#info").textContent'), mode)
    }
    await run('findElement("#cli").value = "claude"; findElement("#nick").value = "Mira"; findElement("#icon").value = "database"; findElement("#model").value = "opus"; findElement("#prompt").value = "逐一复核\\n报告结果"')
    await click('#save')
    const request = { type: 'new', cli: 'claude', name: 'Mira', model: 'opus', prompt: '逐一复核\n报告结果', icon: 'database' }
    assert.deepEqual(await run('sent.splice(0)'), [request])
    await host({ type: 'error', message: 'CLI 不可用' })
    assert.equal(await run('findElement("#panel").open'), true)
    assert.equal(await run('findElement("#prompt").value'), request.prompt)
    await click('#save')
    assert.deepEqual(await run('sent.splice(0)'), [request])
    const mira = { id: 'd', ...request, state: 'starting' }
    await host({ ...room, agents: [...room.agents, mira] })
    assert.equal(await run('findElement("#panel").open'), false)
    await draft('/edit @Vega')
    await key('Enter', { ctrlKey: true })
    assert.equal(await run('findElement("#nick").value'), 'Vega')
    await run('findElement("#nick").value = "Atlas"; findElement("#icon").value = "code"')
    await click('#save')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'edit', id: 'b', name: 'Atlas', icon: 'code' }])
    await host({ ...room, agents: room.agents.map(a => a.id === 'b' ? { ...a, name: 'Atlas', icon: 'code' } : a) })
    await draft('/term @Atlas')
    await key('Enter', { ctrlKey: true })
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'term', id: 'b' }])
    await draft('/close')
    await key('Tab')
    await key('ArrowDown')
    await key('Enter')
    assert.deepEqual(await run('sent'), [])
    assert.match(await run('findElement("#confirm").innerText'), /Atlas/)
    await click('#proceed')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'close', id: 'b' }])
    await draft('/new gemini 检查样本\n第二批')
    await key('Enter', { ctrlKey: true })
    assert.equal(await run('findElement("#cli").value'), 'gemini')
    assert.equal(await run('findElement("#prompt").value'), '检查样本\n第二批')
    await click('#cancel')
    await draft('/unknown')
    await key('Enter', { ctrlKey: true })
    assert.deepEqual(await run('sent'), [])
    assert.equal(await run('findElement("#draft").value'), '/unknown')
  })
  await t.test('failed close requires confirmation for retry and force by session ID', async () => {
    await host({ ...room, agents: room.agents.map(a => a.id === 'b' ? { ...a, state: 'close_failed' } : a) })
    await run('sent.splice(0)')
    for (const [label, type] of [['重试关闭', 'retryClose'], ['强制结束', 'forceClose']]) {
      await click('button[aria-label^="' + label + ' "]')
      assert.deepEqual(await run('sent'), [])
      if (type === 'forceClose') assert.match(await run('findElement("#confirm").innerText'), /未保存/)
      await click('#proceed')
      assert.deepEqual(await run('sent.splice(0)'), [{ type, id:'b' }])
    }
    await host(room)
  })
  await t.test('filters closing agents live in open pickers, commands and hints, highlights code and picks icons', async () => {
    await host(room)
    await draft('@')
    assert.match(await run('findElement("#picker").textContent'), /@Kiln/)
    const closingRoom = { ...room, agents: room.agents.map(a => a.name === 'Kiln' ? { ...a, state: 'closing' } : a) }
    await host(closingRoom)
    assert.doesNotMatch(await run('findElement("#picker").textContent'), /@Kiln/)
    await draft('@')
    assert.doesNotMatch(await run('findElement("#picker").textContent'), /@Kiln/)
    await draft('/close ')
    assert.doesNotMatch(await run('findElement("#picker").textContent'), /@Kiln/)
    await draft('@Kiln 复核')
    assert.match(await run('findElement("#hint").innerText'), /关闭/)
    const codeMsg = '说明\n```js\nconst n = 42\n```'
    await draft(codeMsg)
    assert.equal(await run('findElement("#draftHighlight").textContent'), codeMsg)
    assert.equal(await run('!!findElement("#draftHighlight .hl-keyword")'), true)
    assert.equal(await run('!!findElement("#draftHighlight .hl-number")'), true)
    await click('#shortcutToggle')
    assert.match(await run('findElement("#shortcutHint").textContent'), /Enter 发送/)
    await draft('切换模式后发送')
    await key('Enter')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'say', body: '切换模式后发送' }])
    await host({ type: 'error', message: '复位测试发送态' })
    await click('#dismiss')
    await host({ ...room, agents: [] })
    await draft('零成员笔记')
    assert.match(await run('findElement("#hint").innerText'), /仅记录/)
    await host(room)
    await click('#shortcutToggle')
    assert.match(await run('findElement("#shortcutHint").textContent'), /Ctrl \+ Enter 发送/)
    await click('#launch')
    assert.ok(await run('document.querySelectorAll("#iconGrid .icon-tile").length >= 4'))
    await click('#iconGrid .icon-tile[data-icon="beaker"]')
    assert.equal(await run('findElement("#icon").value'), 'beaker')
    await click('#cancel')
  })
  await t.test('drop or paste into the intended input without posting a message', async () => {
    await host(room)
    await draft('@Vega  复核')
    await run('findElement("#draft").setSelectionRange(6, 6)')
    const drop = (selector, uri) => run('(() => { const d = new DataTransfer(); d.setData("text/uri-list",' +
      JSON.stringify(uri) + '); return findElement("' + selector + '").dispatchEvent(new DragEvent("drop", {dataTransfer:d,bubbles:true,cancelable:true})) })()')
    const paths = ['file:///D:/%E4%B8%AD%20a', 'file:///D:/dir/one.txt']
    assert.equal(await drop('#draft', '# comment\r\n' + paths.join('\r\n')), false)
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'drop', paths, destination: 'draft' }])
    await host({type:'insertPaths',destination:'draft',text:'"D:\\中 a" "D:\\dir\\one.txt"'})
    assert.equal(await run('saved.draft'), '@Vega "D:\\中 a" "D:\\dir\\one.txt" 复核')
    await key('v', {altKey:true,code:'KeyV'})
    assert.deepEqual(await run('sent.splice(0)'), [{type:'clipboard',destination:'draft'}])
    await click('#pickFile')
    await click('#pickFolder')
    assert.deepEqual(await run('sent.splice(0)'), [
      {type:'pick',destination:'draft',folder:false}, {type:'pick',destination:'draft',folder:true}
    ])
    await run('window.pasteImage = selector => { const d = new DataTransfer(); d.items.add(new File(["abc"],"example.png",{type:"image/png"})); return findElement(selector).dispatchEvent(new ClipboardEvent("paste", {clipboardData:d,bubbles:true,cancelable:true})) }')
    assert.equal(await run('pasteImage("#draft")'), false)
    await run('new Promise(done => setTimeout(done,40))')
    assert.deepEqual(await run('sent.splice(0)'), [{type:'image',destination:'draft',png:'YWJj'}])
    await click('#roster [aria-label*=内嵌终端]')
    await run('sent.splice(0)')
    await drop('#terminal', paths.join('\n'))
    assert.deepEqual(await run('sent.splice(0)'), [{type:'drop',paths,destination:'terminal',id:'a'}])
    assert.equal(await run('pasteImage(".xterm-helper-textarea")'), false)
    assert.deepEqual(await run('sent.splice(0)'), [{type:'nativeInput',data:'\x1bv',id:'a'}])
    await host({type:'nativeClosed',id:'a'})
    for (const [name,id,data] of [['Vega','b','\x16'],['Kiln','c','\x1bv']]) {
      await click('#roster [aria-label="打开 ' + name + ' 的内嵌终端"]')
      await run('sent.splice(0)')
      await key('v',{altKey:true,code:'KeyV'})
      assert.equal(await run('pasteImage(".xterm-helper-textarea")'),false)
      assert.deepEqual(await run('sent.splice(0)'), Array(2).fill({type:'nativeInput',id,data}))
      await host({type:'nativeClosed',id})
    }
    assert.equal(await run('findElement("#native").hidden'),true)
    await run('const files = new DataTransfer(); files.items.add(new File(["text"],"no-path.txt")); findElement("#draft").dispatchEvent(new DragEvent("drop",{dataTransfer:files,bubbles:true,cancelable:true}))')
    assert.deepEqual(await run('sent.splice(0)'), [{type:'pick',destination:'draft',folder:false}])
    assert.match(await run('findElement("#error").textContent'), /路径/)
    await click('#dismiss')
  })
  await t.test('changing the editor theme keeps the terminal, selection and draft alive',async()=>{
    await draft('reviewing')
    await click('#roster [aria-label*=内嵌终端]')
    await run('sent.splice(0)')
    await host({type:'nativeSnapshot',id:'a',data:'attached-pty'})
    await run('document.documentElement.style.setProperty("--vscode-editor-background","#eef2fc");document.documentElement.style.setProperty("--vscode-terminal-background","#f3f7fe");document.body.classList.add("vscode-light")')
    await run('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
    assert.equal(await run('getComputedStyle(document.body).backgroundColor'),'rgb(238, 242, 252)')
    assert.equal(await run('getComputedStyle(findElement("#native")).backgroundColor'),'rgb(243, 247, 254)')
    assert.match(await run('findElement("#terminal").textContent'),/attached-pty/)
    assert.equal(await run('findElement("#draft").value'),'reviewing')
    assert.deepEqual(await run('sent.filter(m=>m.type!=="nativeResize")'),[])
    await click('#hideNative')
    await run('document.documentElement.removeAttribute("style");document.body.classList.remove("vscode-light");sent.splice(0)')
  })
  await t.test('older pages survive live updates and the reading position stays put', async () => {
    await draft('')
    await host(room)
    await click('#older')
    await click('#older')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'history', before: 11 }])
    const messages = Array.from({ length: 10 }, (_, i) => ({ ...room.messages[0], id: i + 1, body: '消息 ' + (i + 1) }))
    await host({ type: 'history', messages })
    assert.equal(await run('findElement("article p").textContent'), '消息 1')
    await run('findElement("#feed").scrollTop = 20')
    await host({ ...room, messages: [
      { ...room.messages[1], deliveries: [{ name: 'Kiln', status: 'working' }] },
      { ...room.messages[1], id: 15, body: '新进度' },
    ] })
    assert.equal(await run('document.querySelectorAll("article").length'), 15)
    assert.match(await run('findElement("#log").textContent'), /消息 1.*消息 10/s)
    assert.match(await run('findElement("#log").textContent'), /OldName.*Kiln · 已开始处理.*新进度/s)
    assert.equal(await run('findElement("#feed").scrollTop'), 20)
    assert.equal(await run('findElement("#older").hidden'), true)
    await click('#latest')
    assert.ok(await run('findElement("#feed").scrollTop') > 20)
  })
  await t.test('late mixed receipts update an older page once without moving the reader', async () => {
    const old = { ...room.messages[0], id: 2, body: '消息 2', deliveries: [
      { name: 'Pthahnix', status: 'delivered' },
      { name: 'Reed', status: 'failed', reason: '会话尚未就绪' },
    ] }
    await run('findElement("#feed").scrollTop = 20')
    const order = () => run('Array.from(document.querySelectorAll("#log article"), a => a.dataset.id)')
    const before = await order()
    const update = { ...room, messages: [old, { ...room.messages[1], id: 15, body: '新进度' }] }
    await host(update)
    await host(update)
    assert.deepEqual(await order(), before)
    assert.equal(await run('findElement("article[data-id=\'2\'] p").textContent'), old.body)
    assert.deepEqual(await run('Array.from(document.querySelectorAll("article[data-id=\'2\'] .receipts span"), s => s.textContent)'),
      ['Pthahnix · 已送达', 'Reed · 未投递 · 会话尚未就绪'])
    assert.equal(await run('findElement("#feed").scrollTop'), 20)
    await click('#latest')
  })
  await t.test('keeps conversation, controls and long input inside wide and narrow views', async () => {
    await click('#dismiss')
    const agents = Array.from({ length: 10 }, (_, i) => ({ ...room.agents[i % 3], id: 'member' + i, name: 'Agent' + i }))
    const long = 'A'.repeat(1200)
    await host({ ...room, project: long, agents, messages: [{ ...room.messages[0], id: 16, body: long }] })
    await draft(long)
    for (const [width, height] of [[1300, 770], [880, 510], [380, 670], [320, 470], [250, 400]]) {
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      assert.equal(await run('document.documentElement.scrollWidth'), width)
      assert.equal(await run('document.documentElement.scrollHeight'), height)
      assert.equal(await run('findElement("#feed").scrollWidth === findElement("#feed").clientWidth'), true)
      assert.ok(await run('findElement("#feed").clientWidth') > 200)
      assert.ok(await run('findElement("#feed").clientHeight') > 75, 'message area too short at ' + width)
      assert.ok(await run('findElement("#go").getBoundingClientRect().right') <= width)
    }
    await click('#launch')
    assert.ok(await run('findElement("#panel").scrollWidth <= findElement("#panel").clientWidth'))
    await click('#cancel')
  })
  await t.test('drag and keyboard mark a broadcast, protect direct mentions and delete whole names', async () => {
    await host(room)
    await draft('请复核')
    const name = await run(`(() => {
      const member = findElement('.member[draggable="true"]')
      const dataTransfer = new DataTransfer()
      member.dispatchEvent(new DragEvent('dragstart', {dataTransfer}))
      findElement('#draft').dispatchEvent(new DragEvent('drop', {dataTransfer, cancelable:true}))
      return member.querySelector('strong').textContent
    })()`)
    const first = '请复核**<' + name + '>**'
    assert.equal(await run('findElement("#draft").value'), first)
    assert.ok(await run('CSS.highlights.get("ekko-priority").size'))
    await key('U',{ctrlKey:true,shiftKey:true})
    await key('ArrowDown')
    await key('Enter')
    const second = await run('findElement("#draft").value')
    assert.match(second.slice(first.length), /^\*\*<.+>\*\*$/)
    await key('Backspace')
    assert.equal(await run('findElement("#draft").value'), first)
    await run('findElement("#draft").setSelectionRange(3,3)')
    await key('Delete')
    assert.equal(await run('findElement("#draft").value'), '请复核')
    await draft('@Reed ' + first)
    await click('#go')
    assert.deepEqual(await run('sent.splice(0)'), [])
    await draft(second)
    await run('findElement("#audience").value="queue"')
    await click('#go')
    assert.deepEqual(await run('sent.splice(0)'), [{type:'say',body:second,kind:'all',queueBusy:true}])
    await host({type:'error',message:'恢复草稿'})
    await run('findElement("#audience").value=""')
    await draft('')
  })
  await t.test('all and note are explicit one-shot choices and never override mentions', async () => {
    for (const kind of ['all','note']) {
      await run('findElement("#audience").value=' + JSON.stringify(kind))
      await draft('@Reed check')
      await click('#go')
      assert.deepEqual(await run('sent.splice(0)'), [])
      const body = 'send ' + kind
      await draft(body)
      await click('#go')
      assert.deepEqual(await run('sent.splice(0)'), [{type:'say',body,kind}])
      await host({...room,messages:[...room.messages,{...room.messages[1],id:kind==='all'?901:902,body}]})
      assert.equal(await run('findElement("#audience").value'), '')
    }
  })
  await t.test('groups consecutive same-author messages and highlights fenced code in feed', async () => {
    await host({ ...room, messages: [
      { id: 17, stamp: '2026/12/23 14:10:00', author: 'Kiln', icon: 'code', body: '首条\n```py\ndef run():\n  return 1\n```', deliveries: [] },
      { id: 18, stamp: '2026/12/23 14:11:30', author: 'Kiln', icon: 'code', body: '3分钟内续条', deliveries: [] },
    ] })
    assert.equal(await run("findElement('article[data-id=\"17\"] .hl-keyword')?.textContent"), 'def')
    assert.equal(await run("findElement('article[data-id=\"18\"]').classList.contains('grouped')"), true)
    assert.equal(await run("findElement('article[data-id=\"17\"] .metadata').dataset.id"), '17')
  })
  await t.test('integrates themeTokens, priority highlight, Ctrl+Shift+U, export, closeAll, host drafts, and Ctrl+K', async () => {
    await host(room)
    await run('sent.splice(0)')
    await draft('# 标题\n请优先处理 **<Kiln>**\n```js\nconst ok = 1\n```')
    await host({ type: 'themeTokens', variables: { '--ekko-hl-heading': '#89b4fa', '--ekko-hl-keyword': '#cba6f7' } })
    assert.equal(await run('getComputedStyle(document.documentElement).getPropertyValue("--ekko-hl-heading").trim()'), '#89b4fa')
    assert.equal(await run('getComputedStyle(document.documentElement).getPropertyValue("--ekko-hl-keyword").trim()'), '#cba6f7')
    assert.ok(await run('CSS.highlights.get("ekko-priority").size > 0'), 'expected CSS.highlights ekko-priority preserved after themeTokens')
    await key('U', { ctrlKey: true, shiftKey: true })
    assert.equal(await run('findElement("#picker").hidden'), false, 'expected Ctrl+Shift+U picker open')
    await key('Escape')
    await host({ type: 'themeTokens', variables: { '--ekko-hl-heading': '#0969da' } })
    assert.equal(await run('getComputedStyle(document.documentElement).getPropertyValue("--ekko-hl-keyword").trim()'), '')
    await click('#exportChannel')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'export' }])
    await host({ type: 'exported', outPath: 'D:\\ekko\\out.md', bytes: 512 })
    assert.match(await run('findElement("#error").textContent'), /已导出到.*512/)
    await click('#dismiss')
    await draft('/export')
    await key('Enter', { ctrlKey: true })
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'export' }])
    await draft('/close --all')
    await key('Enter', { ctrlKey: true })
    assert.equal(await run('findElement("#confirm").open'), true)
    await click('#proceed')
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'closeAll' }])
    await host({ type: 'closedAll', closed: [{ id: 'c', name: 'Kiln' }], skipped: [{ id: 'a', name: 'Reed', state: 'manual' }], failed: [] })
    assert.match(await run('findElement("#error").textContent'), /已关闭 1 个会话.*Reed/)
    await click('#dismiss')
    await draft('原始草稿')
    const latestState = await run('composerStates.at(-1)')
    assert.equal(latestState.ready, true)
    await click('#editDraft')
    const editReq = await run('sent.splice(0)')
    assert.equal(editReq.length, 1)
    assert.equal(editReq[0].type, 'editDraft')
    assert.equal(editReq[0].text, '原始草稿')
    await host({ type: 'restoreDraft', text: '原生编辑器更新后', version: editReq[0].version, selectionStart: 2, selectionEnd: 99 })
    assert.equal(await run('findElement("#draft").value'), '原生编辑器更新后')
    assert.equal(await run('findElement("#draft").selectionEnd'), '原生编辑器更新后'.length)
    assert.deepEqual(await run('sent'), [], 'restoreDraft must never auto-send')
    const restoredState = await run('composerStates.at(-1)')
    await host({ type: 'sendDraft', version: restoredState.version })
    assert.deepEqual(await run('sent.splice(0)'), [{ type: 'say', body: '原生编辑器更新后' }])
    await host({ type: 'error', message: '重置发送态' })
    await click('#dismiss')
    const longReply = '> #12\n' + Array.from({ length: 8 }, (_, i) => '第 ' + (i + 1) + ' 行详细过程日志').join('\n')
    await host({ ...room, messages: [...room.messages, { id: 30, stamp: '2026/12/23 14:10:00', author: 'Kiln', icon: 'code', body: longReply, deliveries: [{ name: 'Pthahnix', status: 'delivered' }] }] })
    assert.ok(await run("!!findElement('article[data-id=\"30\"] .ekko-quote')"), 'expected quote-reply bar')
    assert.ok(await run("!!findElement('article[data-id=\"30\"] .ekko-fold')"), 'expected anti-noise fold button')
    await key('k', { ctrlKey: true })
    assert.equal(await run("!!findElement('dialog.ekko-switch[open]')"), true, 'expected Ctrl+K dialog open')
    await key('Escape')
  })
  assert.deepEqual(await run('errors'), [])
})

const http = require("node:http")
const { statSync, createReadStream } = require("node:fs")
const { extname } = require("node:path")

const PALETTE_EXT_DIR = resolve(__dirname, "..")
const PALETTE_MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
}

function createPaletteServer() {
  const routes = new Map()
  let baseUrl = ""
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, baseUrl)
    if (url.pathname === "/") {
      const extension = { path: "/", with(changes) { return { ...this, ...changes } } }
      const webview = { cspSource: baseUrl, asWebviewUri: uri => new URL(uri.path, baseUrl).toString() }
      let html = render(webview, extension)
      const nonce = html.match(/script-src 'nonce-([^']+)'/)[1]
      const shim = `<script nonce="${nonce}">
        (() => {
          const posted = [];
          let saved = null;
          window.__ekkoHost = {
            posted,
            state: () => saved,
            send(msg) { window.dispatchEvent(new MessageEvent("message", { data: msg })); },
          };
          window.acquireVsCodeApi = () => ({
            postMessage(msg) { posted.push(msg); },
            getState() { return saved; },
            setState(next) { saved = next; },
          });
        })();
      </script>`
      html = html.replace("<script nonce=\"", shim + "\n  <script nonce=\"")
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
      res.end(html)
      return
    }
    if (url.pathname === "/media/accent.css") {
      const rev = url.searchParams.get("rev") || ""
      const handler = routes.get(rev)
      if (handler) {
        routes.delete(rev)
        handler(req, res)
        return
      }
    }
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "")
    const full = resolve(PALETTE_EXT_DIR, rel)
    if (!full.startsWith(PALETTE_EXT_DIR) || !existsSync(full) || statSync(full).isDirectory()) {
      res.writeHead(404)
      res.end("Not Found")
      return
    }
    const ext = extname(full).toLowerCase()
    res.writeHead(200, { "Content-Type": PALETTE_MIME[ext] || "application/octet-stream", "Cache-Control": "no-store" })
    createReadStream(full).pipe(res)
  })
  return {
    routes,
    async start() {
      await new Promise(done => server.listen(0, "127.0.0.1", done))
      baseUrl = `http://127.0.0.1:${server.address().port}`
      return baseUrl
    },
    close() {
      return new Promise(done => server.close(() => done()))
    },
  }
}

async function openPalettePage(t, url) {
  const dir = mkdtempSync(join(tmpdir(), "ekko-palette-"))
  const edge = spawn(browser, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--disable-background-networking",
    "--window-size=1280,820", "--remote-debugging-port=0", "--user-data-dir=" + join(dir, "profile"), "about:blank",
  ], { windowsHide: true })
  let socket
  t.after(async () => {
    try { socket?.close() } catch {}
    if (edge.exitCode == null) {
      edge.kill()
      await once(edge, "exit").catch(() => {})
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 })
  })
  const port = await new Promise((resolvePort, rejectPort) => {
    edge.stderr.on("data", data => {
      const match = String(data).match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)
      if (match) resolvePort(match[1])
    })
    edge.once("error", rejectPort)
    edge.once("exit", () => rejectPort(Error("Browser exited during startup")))
  })
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()
  socket = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl)
  await once(socket, "open")
  let seq = 0
  function call(method, params = {}) {
    return new Promise((done, fail) => {
      const ticket = ++seq
      function receive(event) {
        const message = JSON.parse(event.data)
        if (message.id !== ticket) return
        socket.removeEventListener("message", receive)
        if (message.error) fail(Error(message.error.message))
        else done(message.result)
      }
      socket.addEventListener("message", receive)
      socket.send(JSON.stringify({ id: ticket, method, params }))
    })
  }
  async function run(expression) {
    const result = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception.description)
    return result.result.value
  }
  await call("Page.enable")
  const loaded = new Promise(done => socket.addEventListener("message", event => {
    if (JSON.parse(event.data).method === "Page.loadEventFired") done()
  }))
  await call("Page.navigate", { url })
  await loaded
  return { run, call }
}

const pause = ms => new Promise(done => setTimeout(done, ms))
async function waitUntil(check, timeoutMs = 6000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (await check()) return
    await pause(30)
  }
  throw new Error("Condition timed out")
}

function paletteSampleState(extraMessages = []) {
  const base = Array.from({ length: 18 }, (_, i) => ({
    id: i + 1,
    stamp: "2026/12/24 16:00:" + String(i).padStart(2, "0"),
    author: i % 2 ? "Reed" : "Pthahnix",
    icon: i % 2 ? "terminal" : "",
    body: "历史消息 #" + (i + 1) + " — 用于撑开频道滚动条并验证滚动位置保持。",
    deliveries: [{ name: "Reed", status: "working", reason: "" }],
  }))
  return {
    type: "state",
    project: "ekko",
    user: "Pthahnix",
    icons: ["terminal", "code", "beaker"],
    agents: [{
      id: "reed-1", name: "Reed", icon: "terminal", cli: "codex",
      model: "default", effort: "high", fullAccess: true, state: "idle", detail: "",
    }],
    messages: [...base, ...extraMessages],
  }
}

test("latest palette wins", { skip: !existsSync(browser), timeout: 30000 }, async t => {
  const srv = createPaletteServer()
  const baseUrl = await srv.start()
  t.after(() => srv.close())
  const { run } = await openPalettePage(t, baseUrl + "/")
  const accentCss = require("node:fs").readFileSync(join(PALETTE_EXT_DIR, "media", "accent.css"), "utf8")
  await run("window.__ekkoHost.send(" + JSON.stringify(paletteSampleState()) + ")")

  const initial = await run(`({
    activeKey: window.ekkoPalette.state().activeKey,
    marker: getComputedStyle(document.documentElement).getPropertyValue("--ekko-palette").trim(),
    brandColor: getComputedStyle(document.querySelector(".brand")).color,
    draftRect: (() => { const r = document.getElementById("draft").getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
    termRect: (() => { const r = document.getElementById("terminal").getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
  })`)
  assert.equal(initial.activeKey, "base")
  assert.equal(initial.marker, "base")

  // Race: B (rev 1) delayed -> C (rev 2) fails -> B arrives late -> activeKey remains base
  let releaseB
  const bArrived = new Promise(done => {
    srv.routes.set("1", (_req, res) => {
      done()
      releaseB = () => {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" })
        res.end(accentCss)
      }
    })
  })
  const cServed = new Promise(done => {
    srv.routes.set("2", (_req, res) => {
      res.writeHead(500, { "Content-Type": "text/plain", "Cache-Control": "no-store" })
      res.end("boom")
      done()
    })
  })
  await run("window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 1 })")
  await bArrived
  await run("window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 2 })")
  await cServed
  await pause(80)
  releaseB()
  await pause(120)
  assert.equal(await run("window.ekkoPalette.state().activeKey"), "base")
  assert.equal(await run("getComputedStyle(document.querySelector('.brand')).color"), initial.brandColor)

  // 3000ms load timeout
  let releaseTimeout
  const timeoutArrived = new Promise(done => {
    srv.routes.set("3", (_req, res) => {
      done()
      releaseTimeout = () => {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" })
        res.end(accentCss)
      }
    })
  })
  await run("window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 3 })")
  await timeoutArrived
  await pause(3250)
  assert.equal(await run("window.ekkoPalette.state().activeKey"), "base")
  releaseTimeout()
  await pause(120)
  assert.equal(await run("window.ekkoPalette.state().activeKey"), "base")

  // Marker mismatch
  srv.routes.set("4", (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" })
    res.end(":root { --ekko-palette: mismatch; --mint: #ff00ff; } .brand { color: #ff00ff; }")
  })
  await run("window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 4 })")
  await pause(150)
  assert.equal(await run("window.ekkoPalette.state().activeKey"), "base")
  assert.equal(await run("getComputedStyle(document.querySelector('.brand')).color"), initial.brandColor)

  // Dimension anomaly
  srv.routes.set("5", (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" })
    res.end(":root { --ekko-palette: accent; --mint: #f0a868; } #draft { min-height: 160px !important; }")
  })
  await run("window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 5 })")
  await pause(150)
  const afterAnomaly = await run(`({
    activeKey: window.ekkoPalette.state().activeKey,
    draftRect: (() => { const r = document.getElementById("draft").getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
  })`)
  assert.equal(afterAnomaly.activeKey, "base")
  assert.ok(Math.abs(afterAnomaly.draftRect.h - initial.draftRect.h) <= 1)

  // Real accent load + explicit rollback
  await run("window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 6 })")
  await waitUntil(async () => (await run("window.ekkoPalette.state().activeKey")) === "accent")
  const afterAccent = await run(`({
    activeKey: window.ekkoPalette.state().activeKey,
    marker: getComputedStyle(document.documentElement).getPropertyValue("--ekko-palette").trim(),
    brandColor: getComputedStyle(document.querySelector(".brand")).color,
    draftRect: (() => { const r = document.getElementById("draft").getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
    termRect: (() => { const r = document.getElementById("terminal").getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
  })`)
  assert.equal(afterAccent.activeKey, "accent")
  assert.equal(afterAccent.marker, "accent")
  assert.notEqual(afterAccent.brandColor, initial.brandColor)
  assert.ok(Math.abs(afterAccent.draftRect.w - initial.draftRect.w) <= 1)
  assert.ok(Math.abs(afterAccent.draftRect.h - initial.draftRect.h) <= 1)
  assert.ok(Math.abs(afterAccent.termRect.w - initial.termRect.w) <= 1)
  assert.ok(Math.abs(afterAccent.termRect.h - initial.termRect.h) <= 1)

  await run("window.__ekkoHost.send({ type: 'palette', key: 'rollback', revision: 7 })")
  await waitUntil(async () => (await run("window.ekkoPalette.state().activeKey")) === "base")
  assert.equal(await run("getComputedStyle(document.querySelector('.brand')).color"), initial.brandColor)

  // Post-dispose late callback cannot activate
  let releaseAfterDispose
  const disposeReq = new Promise(done => {
    srv.routes.set("8", (_req, res) => {
      done()
      releaseAfterDispose = () => {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" })
        res.end(accentCss)
      }
    })
  })
  await run("window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 8 })")
  await disposeReq
  await run("window.ekkoPalette.dispose()")
  releaseAfterDispose()
  await pause(120)
  assert.equal(await run("window.ekkoPalette.state().activeKey"), "base")
  assert.equal(await run("window.__ekkoHost.posted.filter(m => m.type === 'say').length"), 0)
})

test("preserve composed text", { skip: !existsSync(browser), timeout: 25000 }, async t => {
  const srv = createPaletteServer()
  const baseUrl = await srv.start()
  t.after(() => srv.close())
  const { run } = await openPalettePage(t, baseUrl + "/")
  await run("window.__ekkoHost.send(" + JSON.stringify(paletteSampleState()) + ")")

  const accentCss = require("node:fs").readFileSync(join(PALETTE_EXT_DIR, "media", "accent.css"), "utf8")
  const rev1Served = new Promise(done => {
    srv.routes.set("1", (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" })
      res.end(accentCss)
      done()
    })
  })
  const keys = []
  keys.push(await run(`(() => {
    const draft = document.getElementById("draft")
    window.__draftRef = draft
    draft.focus()
    draft.dispatchEvent(new CompositionEvent("compositionstart", { data: "ni" }))
    return window.ekkoPalette.state().activeKey
  })()`))

  await run("window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 1 })")
  await rev1Served
  await pause(120)
  keys.push(await run("window.ekkoPalette.state().activeKey"))

  await run(`document.getElementById("draft").dispatchEvent(new CompositionEvent("compositionend", { data: "你好" }))`)
  await waitUntil(async () => (await run("window.ekkoPalette.state().activeKey")) === "accent")
  keys.push(await run("window.ekkoPalette.state().activeKey"))

  assert.deepEqual(keys, ["base", "base", "accent"])
  assert.equal(await run("window.__ekkoHost.posted.filter(m => m.type === 'say').length"), 0)

  const draftBeta = "乙 \"D:\\demo\\notes.txt\" 保持草稿"
  await run(`(() => {
    const draft = document.getElementById("draft")
    const feed = document.getElementById("feed")
    draft.value = "甲-第一条消息"
    draft.dispatchEvent(new Event("input"))
    document.getElementById("go").click()
    draft.value = ${JSON.stringify(draftBeta)}
    draft.dispatchEvent(new Event("input"))
    draft.focus()
    draft.setSelectionRange(2, 16, "backward")
    feed.scrollTop = 48
  })()`)

  await run("window.__ekkoHost.send({ type: 'palette', key: 'base', revision: 2 })")
  await waitUntil(async () => (await run("window.ekkoPalette.state().activeKey")) === "base")
  await run("window.__ekkoHost.send({ type: 'palette', key: 'accent', revision: 3 })")
  await waitUntil(async () => (await run("window.ekkoPalette.state().activeKey")) === "accent")

  const confirmed = paletteSampleState([{
    id: 19,
    stamp: "2026/12/24 16:05:00",
    author: "Pthahnix",
    icon: "",
    body: "甲-第一条消息",
    deliveries: [{ name: "Reed", status: "working", reason: "" }],
  }])
  await run("window.__ekkoHost.send(" + JSON.stringify(confirmed) + ")")
  await pause(80)

  const check = await run(`(() => {
    const draft = document.getElementById("draft")
    const feed = document.getElementById("feed")
    return {
      sameNode: draft === window.__draftRef,
      focused: document.activeElement === draft,
      value: draft.value,
      start: draft.selectionStart,
      end: draft.selectionEnd,
      direction: draft.selectionDirection,
      scrollTop: feed.scrollTop,
      sayCount: window.__ekkoHost.posted.filter(m => m.type === "say").length,
      activeKey: window.ekkoPalette.state().activeKey,
    }
  })()`)

  assert.equal(check.sameNode, true)
  assert.equal(check.focused, true)
  assert.equal(check.value, draftBeta)
  assert.equal(check.start, 2)
  assert.equal(check.end, 16)
  assert.equal(check.direction, "backward")
  assert.ok(Math.abs(check.scrollTop - 48) <= 2, "expected scrollTop preserved, got " + check.scrollTop)
  assert.equal(check.sayCount, 1)
  assert.equal(check.activeKey, "accent")
})
