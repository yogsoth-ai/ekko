'use strict'

;(() => {
  const vscode = acquireVsCodeApi()
  const post = window.ekkoPost = message => vscode.postMessage(message)
  const $ = id => document.getElementById(id)
  let room
  window.ekkoAgents = () => room?.agents || []
  const clients = { codex: 'Codex', claude: 'Claude', gemini: 'Gemini' }
  const states = {
    starting: '启动中', idle: '空闲', busy: '工作中', manual: '手动接管',
    interrupting: '打断中', submitting: '提交中', blocked: '暂停投递', closing: '关闭中', external: '外部会话',
  }

  function el(tag, text = '', className = '') {
    const node = document.createElement(tag)
    node.className = className
    node.textContent = text
    return node
  }

  function icon(name) {
    const symbol = /^[a-z0-9-]+$/.test(name) ? name : 'terminal'
    const node = el('i', '', 'codicon codicon-' + symbol)
    node.setAttribute('aria-hidden', 'true')
    return node
  }

  function color(name) {
    let hash = 0
    for (const c of name) hash = (hash * 31 + c.codePointAt(0)) % 5
    return 'tint-' + hash
  }

  function button(label, action) {
    const node = el('button')
    node.type = 'button'
    node.title = label
    node.setAttribute('aria-label', label)
    node.onclick = action
    return node
  }

  function confirmAction(type, agent, command = '') {
    const release = type === 'release'
    const action = release ? '交还终端' : '关闭会话'
    $('confirmTitle').textContent = action + ' · ' + agent.name
    $('confirmText').textContent = release
      ? '请确认原终端的输入框已清空。交还后将恢复自动投递，之前的消息不会补发。'
      : '将结束该会话的进程并关闭对应的终端。频道记录会保留。'
    $('proceed').textContent = release ? '已清空，交还' : action
    $('confirm').querySelector('form').onsubmit = event => {
      event.preventDefault()
      $('confirm').close()
      consume(command)
      post({ type, id: agent.id })
    }
    $('confirm').showModal()
  }

  $('back').onclick = () => $('confirm').close()
  const launchMode = cli => cli === 'claude' ? '最高权限 · bypass' : '最高权限 · YOLO'

  function member(agent) {
    const { id, name, cli, state, model, effort, detail } = agent
    const row = el('div', '', 'row ' + color(name))
    const open = button('打开 ' + name + ' 的原终端', () => post({ type: 'term', id }))
    open.className = 'member'
    const info = el('span')
    const label = clients[cli] + ' · ' + states[state]
    const specs = [model, effort === 'auto' && cli === 'gemini' ? '推理自动' : effort].filter(Boolean).join(' · ')
    const access = state === 'external' ? '' : launchMode(cli)
    const details = [label, specs, access, detail].filter(Boolean)
    open.title = [open.title, ...details].join('\n')
    open.setAttribute('aria-label', [name, ...details, '打开原终端'].join('，'))
    info.append(el('strong', name), el('small', label, state))
    if (specs) info.append(el('small', specs))
    if (access) info.append(el('small', access, 'elevated'))
    open.append(icon(agent.icon), info)
    row.append(open)
    const actions = el('div', '', 'tools')
    if (state !== 'external') {
      const native = button('打开 ' + name + ' 的内嵌终端', () => {
        window.dispatchEvent(new CustomEvent('ekko-open', { detail: { id } }))
      })
      native.append(icon('terminal'))
      actions.append(native)
    }
    const at = button('@' + name, () => insertMention(name))
    at.textContent = '@'
    actions.append(at)
    row.append(actions)
    if (detail) row.append(el('small', detail, 'detail'))
    if (state === 'manual') {
      const release = button('交还 ' + name + ' 的终端', () => confirmAction('release', agent))
      release.className = 'release'
      release.append(icon('reply'), '交还终端')
      row.append(release)
    }
    return row
  }

  function renderMembers() {
    const { agents } = room
    $('count').textContent = agents.length + ' 个'
    $('launch').disabled = false
    const list = $('roster')
    const focus = list.contains(document.activeElement) && document.activeElement.getAttribute('aria-label')
    list.replaceChildren(...agents.map(member))
    if (!agents.length) list.append(el('small', '暂无会话'))
    if (focus) Array.from(list.querySelectorAll('button')).find(node => node.getAttribute('aria-label') === focus)?.focus()
  }

  const receipts = {
    manual: '手动接管，未投递', failed: '未投递', pending: '投递中',
    submitted: '已提交', delivered: '已送达', working: '处理中', interrupting: '打断中',
  }

  function renderMessage(message) {
    const mine = message.author === room.user
    const item = el('article', '', mine ? 'me' : color(message.author))
    item.dataset.id = message.id
    const meta = el('div', '', 'metadata')
    const name = el('b', message.author)
    const stamp = el('time', message.stamp)
    if (mine) meta.append(name, stamp)
    else meta.append(icon(message.icon), stamp, name)

    const body = el('p')
    const parts = message.body.split(/(@[\p{L}\p{N}_.-]+)/u)
    parts.forEach((text, i) => body.append(i % 2 ? el('mark', text) : text))
    item.append(meta, body, renderReceipts(message))
    return item
  }

  function renderReceipts(message) {
    const list = el('div', '', 'receipts')
    for (const { name, status, reason } of message.deliveries) {
      const label = receipts[status] || status
      const text = name + ' · ' + label + (reason && !label.includes(reason) ? ' · ' + reason : '')
      list.append(el('span', text, status))
    }
    if (!message.deliveries.length) list.append('无收件人')
    return list
  }

  const feed = $('feed')
  const log = $('log')
  const rows = new Map()
  const older = button('加载更早的消息', () => {
    older.disabled = true
    post({ type: 'history', before: Number(log.firstElementChild.dataset.id) })
  })
  older.id = 'older'
  older.hidden = true
  older.append(icon('history'), '加载更早的消息')
  feed.prepend(older)
  const latest = button('回到最新消息', () => {
    feed.scrollTop = feed.scrollHeight
    latest.hidden = true
  })
  latest.id = 'latest'
  latest.hidden = true
  latest.append(icon('arrow-down'), '最新')
  $('chat').querySelector('.bar').append(latest)
  const atBottom = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 12
  feed.onscroll = () => { latest.hidden = atBottom() }

  // State contains a sliding window. Keep older nodes, replacing just the receipts that changed.
  function mergeMessages(messages, history = false) {
    const follow = !history && atBottom()
    const anchor = history && log.firstElementChild
    const top = anchor && anchor.getBoundingClientRect().top
    const fragment = document.createDocumentFragment()
    for (const message of messages) {
      const previous = rows.get(message.id)
      const receipts = JSON.stringify(message.deliveries)
      if (previous) {
        if (!history && receipts !== previous.receipts) {
          previous.node.lastElementChild.replaceWith(renderReceipts(message))
          previous.receipts = receipts
        }
        continue
      }
      const node = renderMessage(message)
      fragment.append(node)
      rows.set(message.id, { node, receipts })
    }
    if (history) {
      older.disabled = false
      log.prepend(fragment)
    } else log.append(fragment)
    if (!rows.size || log.firstElementChild.dataset.id === '1' || (history && !messages.length)) older.hidden = true
    else if (!history && !older.dataset.initialized) {
      older.dataset.initialized = 'true'
      older.hidden = false
    }
    $('empty').hidden = rows.size > 0
    $('empty').textContent = room.agents.length ? '暂无频道消息' : '输入 /new 启动第一个会话'
    if (anchor) feed.scrollTop += anchor.getBoundingClientRect().top - top
    if (follow) feed.scrollTop = feed.scrollHeight
    latest.hidden = atBottom()
  }

  const draft = $('draft')
  const saved = vscode.getState() || {}
  const entries = saved.entries || []
  let pointer = entries.length
  let scratch = ''
  let pending
  draft.value = saved.draft || ''

  const panel = $('panel')
  let editing
  let submitted
  let invokingCommand = ''

  function showOptions() {
    const cli = $('cli').value
    const model = { codex: '默认配置', claude: 'opus', gemini: 'auto' }[cli]
    $('model').placeholder = '默认 · ' + model
    const effort = cli === 'gemini' ? '推理强度由 CLI 自动决定' : '推理强度 high'
    $('info').textContent = editing ? '修改名称和图标后，历史消息会保留原身份。'
      : launchMode(cli) + ' · ' + effort
  }

  function previewIcon() {
    const value = $('icon').value
    $('sample').replaceChildren(icon(room.icons.includes(value) ? value : 'question'))
  }

  function settings(agent, cli = 'codex', prompt = '', command = '') {
    if (!room) return
    editing = agent
    invokingCommand = command
    submitted = null
    $('settings').reset()
    $('problem').hidden = true
    $('save').disabled = false
    $('title').textContent = agent ? '编辑会话身份' : '启动独立会话'
    $('save').textContent = agent ? '保存身份' : '启动会话'
    for (const id of ['cliField', 'modelField', 'promptField']) $(id).hidden = !!agent
    $('cli').value = agent?.cli || cli
    let n = 1
    while (room.agents.some(a => a.name === 'Agent' + n)) n++
    $('nick').value = agent?.name || 'Agent' + n
    if (!$('icons').children.length) $('icons').replaceChildren(...room.icons.map(name => new Option(name, name)))
    $('icon').value = agent?.icon || { codex: 'terminal', claude: 'code', gemini: 'beaker' }[cli]
    $('prompt').value = prompt
    showOptions()
    previewIcon()
    panel.showModal()
    $('nick').select()
  }

  function formError(message) {
    submitted = null
    $('save').disabled = false
    $('problem').textContent = message
    $('problem').hidden = false
  }

  $('settings').onsubmit = event => {
    event.preventDefault()
    if (submitted) return
    const name = $('nick').value.trim()
    const icon = $('icon').value.trim()
    if (!name) return formError('请输入项目内名称')
    if (name === room.user || room.agents.some(a => a.id !== editing?.id && a.name === name)) return formError('名字已被占用')
    if (!room.icons.includes(icon)) return formError('请从终端图标列表中选择')
    const request = editing ? { type: 'edit', id: editing.id, name, icon }
      : { type: 'new', cli: $('cli').value, name, icon, model: $('model').value.trim(), prompt: $('prompt').value }
    if (editing && editing.name === name && editing.icon === icon) return panel.close()
    $('save').disabled = true
    $('problem').hidden = true
    submitted = request
    post(request)
  }
  $('settings').onkeydown = event => {
    if (event.key === 'Enter' && event.ctrlKey && !event.isComposing) {
      event.preventDefault()
      $('settings').requestSubmit()
    }
  }
  $('cancel').onclick = () => panel.close()
  $('launch').onclick = () => settings()
  $('icon').oninput = previewIcon
  $('icon').onfocus = () => $('icon').select()
  $('cli').onchange = showOptions
  panel.onclose = () => { submitted = null }

  function updateSettings() {
    if (!panel.open) return
    showOptions()
    if (submitted && room.agents.some(a => a.name === submitted.name && a.icon === submitted.icon &&
        (submitted.type === 'edit' ? a.id === submitted.id : a.cli === submitted.cli))) {
      panel.close()
      consume(invokingCommand)
      draft.focus()
    }
  }

  const commands = {
    '/new': '启动会话', '/close': '关闭会话', '/edit': '名称和图标',
    '/term': '打开原终端', '/release': '交还终端',
  }

  function consume(command) {
    if (!command || draft.value !== command) return
    remember(command)
    draft.value = ''
    updateInput()
  }

  function commandAction(op, agent, command) {
    showChoices([])
    if (op === '/edit') return settings(agent, undefined, '', command)
    if (op === '/term') {
      consume(command)
      return post({ type: 'term', id: agent.id })
    }
    confirmAction(op.slice(1), agent, command)
  }

  function invoke(command) {
    const [, op, arg = '', rest = ''] = command.trim().match(/^(\S+)(?:\s+(\S+)(?:\s+([\s\S]*))?)?$/)
    if (!Object.hasOwn(commands, op)) return showError('未知命令。输入 / 查看可用命令')
    if (op === '/new') {
      const cli = arg.toLowerCase() || 'codex'
      if (!Object.hasOwn(clients, cli)) return showError('请选择 codex、claude 或 gemini')
      return settings(null, cli, rest, command)
    }
    const agent = room.agents.find(a => a.name === arg.replace(/^@/, ''))
    if (!agent || rest) return showError('请指定一个会话，例如 ' + op + ' @Reed')
    if (op === '/release' && agent.state !== 'manual') return showError('该终端未被手动接管')
    commandAction(op, agent, command)
  }

  function commandChoices(prefix, command) {
    const options = Object.entries(commands)
      .filter(([op]) => op.startsWith(prefix))
      .map(([op, help]) => [op, help, () => {
        showChoices([])
        if (op === '/new') return settings(null, 'codex', '', command)
        agentChoices(op, '', command)
      }])
    showChoices(options)
  }

  function agentChoices(op, prefix, command) {
    const options = room.agents
      .filter(a => (op !== '/release' || a.state === 'manual') && a.name.toLowerCase().startsWith(prefix.toLowerCase()))
      .map(a => ['@' + a.name, commands[op], () => commandAction(op, a, command)])
    showChoices(options)
    if (!options.length && !prefix) showError('暂无可操作的会话')
  }

  $('slash').onclick = () => {
    if (!room) return
    draft.focus()
    commandChoices('/', '')
  }

  const picker = $('picker')
  let choices = []
  let choice = 0

  function highlight(index) {
    picker.children[choice]?.setAttribute('aria-selected', 'false')
    choice = (index + choices.length) % choices.length
    const active = picker.children[choice]
    active.setAttribute('aria-selected', 'true')
    draft.setAttribute('aria-activedescendant', active.id)
    active.scrollIntoView({ block: 'nearest' })
  }

  function showChoices(options) {
    choices = options
    picker.hidden = !choices.length
    picker.replaceChildren()
    draft.removeAttribute('aria-activedescendant')
    choices.forEach(([label, hint, action], i) => {
      const item = button(label, action)
      item.id = 'choice-' + i
      item.setAttribute('role', 'option')
      item.tabIndex = -1
      item.onmousedown = event => event.preventDefault()
      item.append(el('span', label), el('small', hint))
      picker.append(item)
    })
    if (choices.length) highlight(0)
  }

  function mentionAtCaret() {
    const left = draft.value.slice(0, draft.selectionStart)
    return left.match(/(?:^|[\s,，;；、])(@[\p{L}\p{N}_.-]*)$/u)?.[1] || ''
  }

  function insertMention(name) {
    const token = mentionAtCaret()
    const start = draft.selectionStart - token.length
    const before = draft.value.slice(0, start)
    const after = draft.value.slice(draft.selectionEnd)
    const prefix = /\S$/.test(before) ? ' ' : ''
    const space = name && !/^\s/.test(after) ? ' ' : ''
    draft.setRangeText(prefix + '@' + name + space, start, draft.selectionEnd, 'end')
    draft.focus()
    draft.dispatchEvent(new Event('input'))
  }

  function complete() {
    const text = draft.value
    if (room && /^\/\w*$/.test(text)) return commandChoices(text, text)
    const target = text.match(/^(\/(?:close|edit|term|release))\s+@?([^\s@]*)$/)
    if (room && target) return agentChoices(target[1], target[2], text)
    const token = mentionAtCaret()
    if (!token || !room) return showChoices([])
    const options = room.agents
      .filter(agent => agent.name.toLowerCase().startsWith(token.slice(1).toLowerCase()))
      .map(agent => ['@' + agent.name, clients[agent.cli] + ' · ' + states[agent.state], () => insertMention(agent.name)])
    showChoices(options)
  }

  $('at').onclick = () => insertMention('')

  function deliveryHint(body) {
    if (pending) return '等待频道确认…'
    if (body.trimStart().startsWith('/')) return '会话操作'
    const names = new Set()
    for (const [token] of mentions(body)) {
      const name = token.slice(1).replace(/\.+$/, '')
      if (token[0] !== '@' || !room?.agents.some(agent => agent.name === name)) return '请核对收件人'
      names.add(name)
    }
    return names.size ? '定向 · ' + names.size + ' 位' : '广播 · 会打断工作中的收件人'
  }

  function updateInput() {
    $('go').disabled = !room || !draft.value.trim() || !!pending
    $('hint').textContent = deliveryHint(draft.value)
    vscode.setState({ ...vscode.getState(), draft: draft.value, entries })
  }

  function remember(text) {
    if (entries.at(-1) !== text) entries.push(text)
    if (entries.length > 100) entries.shift()
    pointer = entries.length
  }

  function recall(event) {
    const up = event.key === 'ArrowUp'
    if (!up && event.key !== 'ArrowDown') return
    if (draft.selectionStart !== draft.selectionEnd || !entries.length) return
    if (pointer === entries.length) {
      if (!up || draft.value.slice(0, draft.selectionStart).includes('\n')) return
      scratch = draft.value
    }
    event.preventDefault()
    pointer = Math.max(0, Math.min(entries.length, pointer + (up ? -1 : 1)))
    draft.value = entries[pointer] ?? scratch
    updateInput()
  }

  function showError(message) {
    $('error').textContent = message
    $('notice').hidden = false
  }

  $('dismiss').onclick = () => { $('notice').hidden = true }

  function send() {
    showChoices([])
    draft.focus()
    const body = draft.value.trim()
    if (!room || !body || pending) return
    $('notice').hidden = true
    if (body.startsWith('/')) return invoke(draft.value)
    pending = { body, draft: draft.value, after: room.messages.at(-1)?.id || 0 }
    updateInput()
    post({ type: 'say', body })
  }

  $('go').onclick = send
  draft.oninput = () => {
    pointer = entries.length
    updateInput()
    complete()
  }
  draft.onclick = complete
  draft.onblur = () => showChoices([])
  draft.onkeyup = event => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) complete()
  }
  draft.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    if (choices.length && ['Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'Escape'].includes(event.key)) {
      event.preventDefault()
      if (event.key === 'Escape') showChoices([])
      else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') highlight(choice + (event.key === 'ArrowUp' ? -1 : 1))
      else if (!event.repeat) choices[choice][2]()
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!event.repeat) send()
    } else recall(event)
  }


  const baseStyleLink = $('ekko-base-style')
  const accentTemplateLink = $('ekko-palette-accent')
  const accentBaseHref = (() => {
    if (!baseStyleLink || !accentTemplateLink) return null
    try {
      const baseUrl = new URL(baseStyleLink.href, location.href)
      const accentUrl = new URL(accentTemplateLink.href, location.href)
      return accentUrl.origin === baseUrl.origin ? accentUrl.toString() : null
    } catch { return null }
  })()
  let lastBaseBrandColor = getComputedStyle(document.querySelector('.brand')).color
  let activeKey = 'base'
  let previousKey = 'base'
  let activeLink = null
  let latestRevision = 0
  let inflight = null
  let deferred = null
  let composing = false
  let paletteDisposed = false

  function rectOf(node) {
    const r = node.getBoundingClientRect()
    return { w: r.width, h: r.height }
  }

  function snapshotMetrics() {
    const draftNode = $('draft')
    const draftStyle = getComputedStyle(draftNode)
    return {
      brandColor: getComputedStyle(document.querySelector('.brand')).color,
      draft: rectOf(draftNode),
      terminal: rectOf($('terminal')),
      visibility: draftStyle.visibility,
      pointerEvents: draftStyle.pointerEvents,
    }
  }

  function cancelPendingPalette() {
    if (inflight) {
      inflight.cancelled = true
      clearTimeout(inflight.timer)
      inflight.link.onload = null
      inflight.link.onerror = null
      inflight.link.remove()
      inflight = null
    }
    if (deferred) {
      deferred.link?.remove()
      deferred = null
    }
  }

  function commitPalette(revision, targetKey, candidateLink) {
    if (paletteDisposed || revision !== latestRevision) {
      candidateLink?.remove()
      return false
    }
    if (composing) {
      deferred = { revision, targetKey, link: candidateLink }
      return false
    }
    if (targetKey === activeKey) {
      candidateLink?.remove()
      return true
    }
    const before = snapshotMetrics()
    if (activeKey === 'base') lastBaseBrandColor = before.brandColor
    const prevLink = activeLink
    const prevKey = activeKey
    if (prevLink) {
      prevLink.disabled = true
      prevLink.media = 'not all'
    }
    if (targetKey === 'accent' && candidateLink) {
      candidateLink.media = 'all'
      candidateLink.disabled = false
    }
    const marker = getComputedStyle(document.documentElement).getPropertyValue('--ekko-palette').trim()
    const after = snapshotMetrics()
    const markerOk = marker === targetKey
    const colorOk = targetKey === 'accent'
      ? Boolean(after.brandColor) && after.brandColor !== lastBaseBrandColor && after.brandColor !== 'rgba(0, 0, 0, 0)'
      : after.brandColor === lastBaseBrandColor
    const geomOk = Math.abs(after.draft.w - before.draft.w) <= 1 &&
      Math.abs(after.draft.h - before.draft.h) <= 1 &&
      Math.abs(after.terminal.w - before.terminal.w) <= 1 &&
      Math.abs(after.terminal.h - before.terminal.h) <= 1 &&
      after.visibility !== 'hidden' &&
      after.pointerEvents !== 'none'
    if (!markerOk || !colorOk || !geomOk) {
      if (candidateLink) {
        candidateLink.disabled = true
        candidateLink.media = 'not all'
        candidateLink.remove()
      }
      if (prevLink) {
        prevLink.media = 'all'
        prevLink.disabled = false
      }
      return false
    }
    if (prevLink) prevLink.remove()
    previousKey = prevKey
    activeKey = targetKey
    activeLink = targetKey === 'accent' ? candidateLink : null
    return true
  }

  function swapStylesheet(key, revision) {
    if (paletteDisposed) return false
    if (!Number.isSafeInteger(revision) || revision <= latestRevision) return false
    if (key !== 'base' && key !== 'accent' && key !== 'rollback') return false
    latestRevision = revision
    cancelPendingPalette()
    const targetKey = key === 'rollback' ? previousKey : key
    if (targetKey === 'base') return commitPalette(revision, 'base', null)
    if (!accentBaseHref) return false
    const url = new URL(accentBaseHref)
    url.searchParams.set('rev', String(revision))
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = url.toString()
    link.media = 'not all'
    link.dataset.paletteCandidate = String(revision)
    const req = { revision, targetKey, link, cancelled: false, timer: null }
    const abort = () => {
      if (req.cancelled) return
      req.cancelled = true
      clearTimeout(req.timer)
      link.onload = null
      link.onerror = null
      link.remove()
      if (inflight === req) inflight = null
    }
    req.timer = setTimeout(abort, 3000)
    link.onload = () => {
      if (req.cancelled || paletteDisposed || revision !== latestRevision) return abort()
      clearTimeout(req.timer)
      link.onload = null
      link.onerror = null
      if (inflight === req) inflight = null
      commitPalette(revision, targetKey, link)
    }
    link.onerror = abort
    inflight = req
    document.head.append(link)
    return true
  }

  function disposePalette() {
    if (paletteDisposed) return
    paletteDisposed = true
    cancelPendingPalette()
    document.removeEventListener('compositionstart', onCompositionStart, true)
    document.removeEventListener('compositionend', onCompositionEnd, true)
    window.removeEventListener('pagehide', disposePalette)
    window.removeEventListener('beforeunload', disposePalette)
  }

  const onCompositionStart = () => { composing = true }
  const onCompositionEnd = () => {
    composing = false
    if (deferred && !paletteDisposed) {
      const ready = deferred
      deferred = null
      commitPalette(ready.revision, ready.targetKey, ready.link)
    }
  }
  document.addEventListener('compositionstart', onCompositionStart, true)
  document.addEventListener('compositionend', onCompositionEnd, true)
  window.addEventListener('pagehide', disposePalette)
  window.addEventListener('beforeunload', disposePalette)
  window.ekkoPalette = {
    swap: swapStylesheet,
    state: () => ({ activeKey, previousKey, latestRevision, composing, disposed: paletteDisposed }),
    dispose: disposePalette,
  }

  window.addEventListener('message', ({ data }) => {
    if (data.type === 'palette') return swapStylesheet(data.key, data.revision)
    if (data.type === 'history') return mergeMessages(data.messages, true)
    if (data.type === 'error') {
      older.disabled = false
      if (panel.open && submitted) return formError(data.message)
      if (pending && draft.value !== pending.draft) {
        remember(pending.draft)
        showError(data.message + ' · 原文已保留在输入历史中')
      } else showError(data.message)
      pending = null
      updateInput()
      return
    }
    if (data.type !== 'state') return
    const first = !room
    room = data
    if (first) {
      $('user').textContent = room.user
      draft.focus()
    }
    if (pending && room.messages.some(message => message.id > pending.after &&
        message.author === room.user && message.body === pending.body)) {
      remember(pending.draft)
      if (draft.value === pending.draft) draft.value = ''
      pending = null
    }
    updateInput()
    $('project').textContent = room.project
    $('project').title = room.project
    renderMembers()
    updateSettings()
    $('channel').textContent = room.project.split(/[\\/]/).filter(Boolean).at(-1)
    mergeMessages(room.messages)
  })

  post({ type: 'ready' })
})()
