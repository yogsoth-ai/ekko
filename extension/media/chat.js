'use strict'

;(() => {
  const vscode = acquireVsCodeApi()
  const post = window.ekkoPost = message => vscode.postMessage(message)
  const $ = id => document.getElementById(id)
  let room
  window.ekkoAgents = () => room?.agents || []
  const clients = { codex: 'Codex', claude: 'Claude', gemini: 'Gemini' }
  const states = {
    starting: '启动中', idle: '空闲', busy: '工作中', manual: '手动接管', input_guard: '输入保护',
    interrupting: '打断中', submitting: '提交中', blocked: '暂停投递', closing: '关闭中', close_failed: '未确认退出', external: '外部会话',
  }
  const { renderHighlighted } = window.ekkoHighlight || {}
  const { markers, deletion } = window.ekkoPriority
  const agentType = 'application/x-ekko-agent'
  const { renderIconGrid } = window.ekkoIconPicker || {}
  const { normalizeSendMode, selectableAgents, describeDelivery, resolveSendKey, shortcutFooter, shouldGroupMessage } = window.ekkoComposer || {}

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
    const force = type === 'forceClose'
    const action = release ? '交还终端' : force ? '强制结束' : type === 'retryClose' ? '重试关闭' : '关闭会话'
    $('confirmTitle').textContent = action + ' · ' + agent.name
    $('confirmText').textContent = release
      ? '请确认原终端的输入框已清空。交还后，终端刷新并显示空闲空框时才恢复投递，之前的消息不会补发。'
      : force ? '将强制结束该终端进程，未保存的工作可能丢失。'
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

  function confirmCloseAll(command = '') {
    $('confirmTitle').textContent = '批量关闭会话'
    $('confirmText').textContent = '将关闭所有可关闭的会话，手动接管或输入保护中的终端将保留。频道记录会保留。'
    $('proceed').textContent = '批量关闭'
    $('confirm').querySelector('form').onsubmit = event => {
      event.preventDefault()
      $('confirm').close()
      consume(command)
      post({ type: 'closeAll' })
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
    open.draggable = !['closing', 'close_failed'].includes(state)
    if (open.draggable) {
      open.ondragstart = event => {
        event.dataTransfer.setData(agentType, id)
        event.dataTransfer.effectAllowed = 'copy'
      }
      details.push('拖入输入框以加急')
    }
    open.title = [open.title, ...details].join('\n')
    open.setAttribute('aria-label', [name, ...details, '打开原终端'].join('，'))
    info.append(el('strong', name), el('small', label, state))
    if (specs) info.append(el('small', specs))
    if (access) info.append(el('small', access, 'elevated'))
    open.append(icon(agent.icon), info)
    row.append(open)
    const actions = el('div', '', 'tools')
    if (state === 'close_failed') {
      for (const [type, label] of [['retryClose','重试关闭'],['forceClose','强制结束']]) {
        const control = button(label + ' ' + name, () => confirmAction(type, agent))
        control.textContent = label
        control.className = 'release'
        row.append(control)
      }
      open.disabled = true
      if (detail) row.append(el('small', detail, 'detail'))
      return row
    }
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
    if (state === 'manual' || state === 'input_guard') {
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
    manual: '手动接管，未投递', failed: '未投递', pending: '投递中', queued: '已排队', skipped: '已跳过',
    submitted: '已写入终端', unconfirmed: '待核对', delivered: '已送达', working: '已开始处理', interrupting: '打断中',
  }

  function appendProse(target, text) {
    const parts = text.split(/(@[\p{L}\p{N}_.-]+)/u)
    parts.forEach((part, i) => target.append(i % 2 ? el('mark', part) : part))
  }

  function renderMessage(message, grouped = false) {
    const mine = message.author === room.user
    const cls = (mine ? 'me' : color(message.author)) + (grouped ? ' grouped' : '')
    const item = el('article', '', cls)
    item.dataset.id = message.id
    const meta = el('div', '', 'metadata')
    meta.dataset.id = message.id
    const name = el('b', message.author)
    const stamp = el('time', message.stamp)
    if (mine) meta.append(name, stamp)
    else meta.append(icon(message.icon), stamp, name)

    const body = el('p')
    if (renderHighlighted) {
      body.append(renderHighlighted(message.body, document, { renderText: appendProse }))
    } else {
      appendProse(body, message.body)
    }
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
    if (message.refMessage) list.append('沿用 #' + message.refMessage + ' · 未重复唤醒')
    else if (!message.deliveries.length) list.append(message.kind === 'note' ? '仅记录' : '无收件人')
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

  let lastRendered = null

  // State contains a sliding window. Keep older nodes, replacing just the receipts that changed.
  function mergeMessages(messages, history = false) {
    const follow = !history && atBottom()
    const anchor = history && log.firstElementChild
    const top = anchor && anchor.getBoundingClientRect().top
    const fragment = document.createDocumentFragment()
    let prev = history ? null : lastRendered
    for (const message of messages) {
      const previous = rows.get(message.id)
      const receipts = JSON.stringify(message.deliveries)
      if (previous) {
        if (!history && receipts !== previous.receipts) {
          previous.node.lastElementChild.replaceWith(renderReceipts(message))
          previous.receipts = receipts
        }
        prev = message
        continue
      }
      const grouped = !!(shouldGroupMessage && shouldGroupMessage(prev, message))
      const node = renderMessage(message, grouped)
      fragment.append(node)
      rows.set(message.id, { node, receipts, message })
      prev = message
      if (!history) lastRendered = message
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
  const draftHighlight = $('draftHighlight')
  const saved = vscode.getState() || {}
  const entries = saved.entries || []
  let sendMode = normalizeSendMode ? normalizeSendMode(saved.sendMode) : 'ctrlEnter'
  let pointer = entries.length
  let scratch = ''
  let pending
  draft.value = saved.draft || ''
  let draftVersion = 0
  let lastDraftText = draft.value
  let useHostSendKey = Boolean(saved.useHostSendKey)
  let composerReadyMounted = false
  let lastComposerState = ''

  function isComposerReady() {
    return Boolean(room && document.activeElement === draft && !choices.length && !composing && !pending && !document.querySelector('dialog[open]'))
  }

  function syncComposerState(force = false) {
    if (draft.value !== lastDraftText) {
      draftVersion += 1
      lastDraftText = draft.value
    }
    if (!composerReadyMounted) return
    const ready = isComposerReady()
    const key = ready + '|' + useHostSendKey + '|' + draftVersion
    if (!force && key === lastComposerState) return
    lastComposerState = key
    post({ type: 'composerState', ready, useHostSendKey, version: draftVersion })
  }

  function requestEditDraft(command = '') {
    consume(command)
    syncComposerState()
    post({ type: 'editDraft', text: draft.value, version: draftVersion, selectionStart: draft.selectionStart, selectionEnd: draft.selectionEnd })
  }

  function syncDraftHighlight() {
    if (!draftHighlight || !renderHighlighted) return
    const value = draft.value
    const trailing = value.endsWith('\n') ? value + ' ' : value
    draftHighlight.replaceChildren(renderHighlighted(trailing, document))
    if (window.CSS?.highlights) {
      const tags = markers(value)
      const ranges = []
      const walker = document.createTreeWalker(draftHighlight, NodeFilter.SHOW_TEXT)
      let offset = 0
      let index = 0
      for (let node = walker.nextNode(); node && index < tags.length; node = walker.nextNode()) {
        const limit = offset + node.length
        while (index < tags.length && tags[index].start < limit) {
          const tag = tags[index]
          const range = document.createRange()
          range.setStart(node, Math.max(0, tag.start - offset))
          range.setEnd(node, Math.min(node.length, tag.end - offset))
          ranges.push(range)
          if (tag.end > limit) break
          index++
        }
        offset = limit
      }
      CSS.highlights.set('ekko-priority', new Highlight(...ranges))
    }
    draftHighlight.scrollTop = draft.scrollTop
    draftHighlight.scrollLeft = draft.scrollLeft
  }

  function applySendMode(nextMode) {
    sendMode = normalizeSendMode ? normalizeSendMode(nextMode) : 'ctrlEnter'
    if ($('shortcutHint') && shortcutFooter) $('shortcutHint').textContent = shortcutFooter(sendMode)
    if ($('shortcutToggle')) $('shortcutToggle').textContent = sendMode === 'ctrlEnter' ? 'Ctrl+Enter 发送' : 'Enter 发送'
    $('go').title = sendMode === 'ctrlEnter' ? '发送 (Ctrl+Enter)' : '发送 (Enter)'
    vscode.setState({ ...vscode.getState(), draft: draft.value, entries, sendMode, useHostSendKey })
    syncComposerState()
  }

  if ($('shortcutToggle')) {
    $('shortcutToggle').onclick = () => {
      applySendMode(sendMode === 'ctrlEnter' ? 'enter' : 'ctrlEnter')
      draft.focus()
    }
  }
  draft.onscroll = () => {
    if (!draftHighlight) return
    draftHighlight.scrollTop = draft.scrollTop
    draftHighlight.scrollLeft = draft.scrollLeft
  }
  draft.addEventListener('focus', () => syncComposerState())
  draft.addEventListener('blur', () => syncComposerState())
  $('confirm').addEventListener('close', () => syncComposerState())
  if ($('exportChannel')) $('exportChannel').onclick = () => post({ type: 'export' })
  if ($('editDraft')) $('editDraft').onclick = () => requestEditDraft()
  applySendMode(sendMode)
  syncDraftHighlight()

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

  let showAllIcons = false

  function refreshIconGrid(query = '') {
    const grid = $('iconGrid')
    if (!grid || !room || !renderIconGrid) return
    const selected = $('icon').value.trim()
    renderIconGrid(grid, room.icons, {
      selected,
      query,
      showAll: showAllIcons,
      onToggleAll: next => {
        showAllIcons = next
        refreshIconGrid(query)
      },
    }, picked => {
      $('icon').value = picked
      previewIcon()
      refreshIconGrid('')
    })
  }

  function previewIcon() {
    const value = $('icon').value.trim()
    $('sample').replaceChildren(icon(room.icons.includes(value) ? value : 'question'))
  }

  function settings(agent, cli = 'codex', prompt = '', command = '') {
    if (!room) return
    editing = agent
    invokingCommand = command
    submitted = null
    showAllIcons = false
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
    $('icon').value = agent?.icon || { codex: 'terminal', claude: 'code', gemini: 'beaker' }[cli]
    $('prompt').value = prompt
    showOptions()
    previewIcon()
    refreshIconGrid('')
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
  $('icon').oninput = () => {
    previewIcon()
    const typed = $('icon').value.trim()
    refreshIconGrid(room?.icons.includes(typed) ? '' : typed)
  }
  $('icon').onfocus = () => $('icon').select()
  $('cli').onchange = showOptions
  panel.onclose = () => { submitted = null; syncComposerState() }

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
    '/term': '打开原终端', '/release': '交还终端', '/export': '导出频道记录', '/draft': '原生编辑器起草',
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
    if (op === '/export') {
      if (arg || rest) return showError('/export 不需要额外参数')
      consume(command)
      return post({ type: 'export' })
    }
    if (op === '/draft') {
      if (arg || rest) return showError('/draft 不需要额外参数')
      return requestEditDraft(command)
    }
    if (op === '/close' && arg === '--all') {
      if (rest) return showError('/close --all 不需要额外参数')
      return confirmCloseAll(command)
    }
    const active = selectableAgents ? selectableAgents(room.agents, op) : room.agents
    const agent = active.find(a => a.name === arg.replace(/^@/, ''))
    if (!agent || rest) return showError('请指定一个可操作的会话，例如 ' + op + ' @Reed')
    if (op === '/release' && !['manual','input_guard'].includes(agent.state)) return showError('该终端无需交还')
    commandAction(op, agent, command)
  }

  function commandChoices(prefix, command) {
    const options = Object.entries(commands)
      .filter(([op]) => op.startsWith(prefix))
      .map(([op, help]) => [op, help, () => {
        showChoices([])
        if (op === '/new') return settings(null, 'codex', '', command)
        if (op === '/export') { consume(command); return post({ type: 'export' }) }
        if (op === '/draft') return requestEditDraft(command)
        agentChoices(op, '', command)
      }])
    showChoices(options)
  }

  let openPickerContext = null

  function agentChoices(op, prefix, command, silent = false) {
    const pool = selectableAgents ? selectableAgents(room.agents, op, prefix) : room.agents
    const options = pool
      .map(a => ['@' + a.name, commands[op], () => commandAction(op, a, command)])
    if (op === '/close' && '--all'.startsWith(String(prefix || '').toLowerCase())) {
      options.push(['--all', '批量关闭（保留受保护终端）', () => confirmCloseAll(command)])
    }
    showChoices(options)
    openPickerContext = options.length ? { kind: 'agent', op, prefix, command } : null
    if (!options.length && !prefix && !silent) showError('暂无可操作的会话')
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
    if (!choices.length) openPickerContext = null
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
    syncComposerState()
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
    const pool = selectableAgents ? selectableAgents(room.agents, '@', token.slice(1)) : room.agents
    const options = pool
      .map(agent => ['@' + agent.name, clients[agent.cli] + ' · ' + states[agent.state], () => insertMention(agent.name)])
    showChoices(options)
  }

  $('at').onclick = () => insertMention('')

  function insertPriority(agent) {
    if (!agent || ['closing', 'close_failed'].includes(agent.state)) return showError('该成员已离线或正在关闭')
    draft.focus()
    draft.setRangeText('**<' + agent.name + '>**', draft.selectionStart, draft.selectionEnd, 'end')
    draft.dispatchEvent(new Event('input'))
  }

  function choosePriority() {
    draft.focus()
    const agents = selectableAgents(room?.agents)
    if (!agents.length) return showError('暂无可加急的会话')
    showChoices(agents.map(agent => [agent.name, '加急 · ' + states[agent.state],
      () => insertPriority(room.agents.find(a => a.id === agent.id))]))
  }

  $('priority').onclick = choosePriority
  draft.addEventListener('drop', event => {
    const id = event.dataTransfer.getData(agentType)
    if (!id) return
    event.preventDefault()
    event.stopImmediatePropagation()
    insertPriority(room.agents.find(a => a.id === id))
  })

  function priorityError(body, tags) {
    if (!tags.length) return ''
    if ($('audience').value === 'note') return '仅记录不能加急'
    if (!mentions(body).next().done) return '请分开发送 @ 定向消息与加急广播'
    const active = selectableAgents(room?.agents)
    const missing = tags.find(tag => !active.some(agent => agent.name === tag.name))
    return missing ? '加急对象不可用 · ' + missing.name : ''
  }

  function deliveryHint(body) {
    const mode = $('audience').value
    const tags = markers(body)
    if (!pending && tags.length) {
      return priorityError(body, tags) || '广播 · 加急 ' + [...new Set(tags.map(tag => tag.name))].join('、') +
        (mode === 'queue' ? ' · 其余忙时排队' : ' · 其余忙时跳过')
    }
    if (describeDelivery) return describeDelivery(body, room?.agents, mentions, !!pending, mode)
    if (pending) return '等待频道确认…'
    if (body.trimStart().startsWith('/')) return '会话操作'
    return '请核对投递方式'
  }

  function updateInput() {
    $('go').disabled = !room || !draft.value.trim() || !!pending
    $('hint').textContent = deliveryHint(draft.value)
    syncDraftHighlight()
    vscode.setState({ ...vscode.getState(), draft: draft.value, entries, sendMode, useHostSendKey })
    syncComposerState()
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
    const mode = $('audience').value
    const tags = markers(body)
    const error = priorityError(body, tags)
    if (error) return showError(error)
    const kind = mode === 'queue' || tags.length ? 'all' : mode
    if (kind && !mentions(body).next().done) return showError('点名时请选自动。引用名字请用反引号。')
    pending = { body, draft: draft.value, after: room.messages.at(-1)?.id || 0 }
    updateInput()
    const request = { type: 'say', body }
    if (kind) request.kind = kind
    if (mode === 'queue') request.queueBusy = true
    post(request)
  }

  $('go').onclick = send
  $('audience').onchange = updateInput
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
    if (event.isComposing || event.keyCode === 229) return
    if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'u') {
      event.preventDefault()
      if (!event.repeat) choosePriority()
      return
    }
    const plain = !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
    if (plain && ['Backspace', 'Delete'].includes(event.key) && draft.selectionStart === draft.selectionEnd) {
      const tag = deletion(draft.value, draft.selectionStart, event.key)
      if (tag) {
        event.preventDefault()
        draft.setRangeText('', tag.start, tag.end, 'end')
        draft.dispatchEvent(new Event('input'))
        return
      }
    }
    if (plain && choices.length && ['Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'Escape'].includes(event.key)) {
      event.preventDefault()
      if (event.key === 'Escape') showChoices([])
      else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') highlight(choice + (event.key === 'ArrowUp' ? -1 : 1))
      else if (!event.repeat) choices[choice][2]()
      return
    }
    const action = useHostSendKey && event.key === 'Enter'
      ? (!event.ctrlKey && !event.metaKey && !event.altKey ? 'newline' : 'ignore')
      : (resolveSendKey ? resolveSendKey(event, sendMode) : (plain && event.key === 'Enter' ? 'send' : 'other'))
    if (action === 'send') {
      event.preventDefault()
      if (!event.repeat) send()
      return
    }
    if (plain && action === 'other') recall(event)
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
    $('paletteToggle').setAttribute('aria-pressed', String(activeKey === 'accent'))
    activeLink = targetKey === 'accent' ? candidateLink : null
    return true
  }

  $('paletteToggle').onclick = () => swapStylesheet(activeKey === 'accent' ? 'base' : 'accent', latestRevision + 1)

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

  const onCompositionStart = () => { composing = true; syncComposerState() }
  const onCompositionEnd = () => {
    composing = false
    syncComposerState()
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
    if (data.type === 'exported') return showError('已导出到 ' + data.outPath + '（' + data.bytes + ' 字节）')
    if (data.type === 'closedAll') {
      const closed = (data.closed || []).length
      const skipped = (data.skipped || []).map(x => x.name).filter(Boolean)
      const failed = (data.failed || []).length
      const parts = ['已关闭 ' + closed + ' 个会话']
      if (skipped.length) parts.push('保留受保护会话：' + skipped.join('、'))
      if (failed) parts.push(failed + ' 个关闭失败')
      return showError(parts.join(' · '))
    }
    if (data.type === 'sendDraft') {
      if (isComposerReady() && data.version === draftVersion) send()
      return
    }
    if (data.type === 'editDraft') {
      if (isComposerReady() && data.version === draftVersion) requestEditDraft()
      return
    }
    if (data.type === 'restoreDraft') {
      if (data.version !== draftVersion || typeof data.text !== 'string') return
      draft.value = data.text
      const start = Math.max(0, Math.min(data.text.length, Number(data.selectionStart) || 0))
      const end = Math.max(start, Math.min(data.text.length, Number(data.selectionEnd ?? start) || start))
      draft.focus()
      draft.setSelectionRange(start, end)
      updateInput()
      return
    }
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
      $('audience').value = ''
      pending = null
    }
    updateInput()
    $('project').textContent = room.project
    $('project').title = room.project
    renderMembers()
    updateSettings()
    if (!picker.hidden) {
      if (openPickerContext?.kind === 'agent') {
        const { op, prefix, command } = openPickerContext
        agentChoices(op, prefix, command, true)
      } else {
        complete()
      }
    }
    $('channel').textContent = room.project.split(/[\\/]/).filter(Boolean).at(-1)
    mergeMessages(room.messages)
  })

  globalThis.EkkoDiscordian?.mount({ rows, post, attachmentBase: document.body.dataset.attachmentBase || '' })
  composerReadyMounted = true
  post({ type: 'ready' })
  syncComposerState(true)
})()
