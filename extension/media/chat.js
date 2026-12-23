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
    interrupting: '打断中', blocked: '暂停投递', closing: '关闭中', external: '外部会话',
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

  function confirmAction(type, agent) {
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
      post({ type, id: agent.id })
    }
    $('confirm').showModal()
  }

  $('back').onclick = () => $('confirm').close()
  $('access').onclick = () => post({ type: 'access' })

  function member(agent) {
    const { id, name, cli, state, model, effort, detail } = agent
    const row = el('div', '', 'row ' + color(name))
    const open = button('打开 ' + name + ' 的原终端', () => post({ type: 'term', id }))
    open.className = 'member'
    const info = el('span')
    const label = clients[cli] + ' · ' + states[state]
    const specs = [model, effort].filter(Boolean).join(' · ')
    const details = [label, specs, detail].filter(Boolean)
    open.title = [open.title, ...details].join('\n')
    open.setAttribute('aria-label', [name, ...details, '打开原终端'].join('，'))
    info.append(el('strong', name), el('small', label, state))
    if (specs) info.append(el('small', specs))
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
    const { agents, fullAccess } = room
    $('count').textContent = agents.length + ' 个'
    $('access').disabled = false
    $('access').setAttribute('aria-pressed', String(fullAccess))
    $('access').replaceChildren(icon(fullAccess ? 'unlock' : 'lock'), fullAccess ? '新会话 · 最高权限' : '新会话 · 默认权限')
    const list = $('roster')
    const focus = list.contains(document.activeElement) && document.activeElement.getAttribute('aria-label')
    list.replaceChildren(...agents.map(member))
    if (!agents.length) list.append(el('small', '暂无会话'))
    if (focus) Array.from(list.querySelectorAll('button')).find(node => node.getAttribute('aria-label') === focus)?.focus()
  }

  const receipts = {
    manual: '手动接管，未投递', failed: '未投递', pending: '投递中',
    submitted: '已提交', delivered: '已送达', working: '已开工', interrupting: '打断中',
  }

  function renderMessage(message) {
    const mine = message.author === room.user
    const item = el('article', '', mine ? 'me' : color(message.author))
    const meta = el('div', '', 'metadata')
    const name = el('b', message.author)
    const stamp = el('time', message.stamp)
    if (mine) meta.append(name, stamp)
    else meta.append(icon(message.icon), stamp, name)

    const body = el('p')
    const parts = message.body.split(/(@[\p{L}\p{N}_.-]+)/u)
    parts.forEach((text, i) => body.append(i % 2 ? el('mark', text) : text))
    const list = el('div', '', 'receipts')
    for (const { name, status, reason } of message.deliveries) {
      const label = receipts[status] || status
      const text = name + ' · ' + label + (reason && !label.includes(reason) ? ' · ' + reason : '')
      list.append(el('span', text, status))
    }
    if (!message.deliveries.length) list.append('无收件人')
    item.append(meta, body, list)
    return item
  }

  const draft = $('draft')
  const saved = vscode.getState() || {}
  const entries = saved.entries || []
  let pointer = entries.length
  let scratch = ''
  let pending
  draft.value = saved.draft || ''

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
    const token = mentionAtCaret()
    if (!token || !room) return showChoices([])
    const options = room.agents
      .filter(agent => agent.name.toLowerCase().startsWith(token.slice(1).toLowerCase()))
      .map(agent => ['@' + agent.name, clients[agent.cli] + ' · ' + states[agent.state], () => insertMention(agent.name)])
    showChoices(options)
  }

  $('at').onclick = () => insertMention('')

  function updateInput() {
    $('go').disabled = !room || !draft.value.trim() || !!pending
    const names = new Set(draft.value.match(/@[\p{L}\p{N}_.-]+/gu))
    $('hint').textContent = pending ? '等待频道确认…' : names.size ? '定向 · ' + names.size + ' 位' : '广播 · 会打断工作中的收件人'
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

  window.addEventListener('message', ({ data }) => {
    if (data.type === 'error') {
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
    $('channel').textContent = room.project.split(/[\\/]/).filter(Boolean).at(-1)
    $('log').replaceChildren(...room.messages.map(renderMessage))
    $('empty').hidden = room.messages.length > 0
    $('empty').textContent = '暂无频道消息'
    $('feed').scrollTop = $('feed').scrollHeight
  })

  post({ type: 'ready' })
})()
