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

  window.addEventListener('message', ({ data }) => {
    if (data.type !== 'state') return
    room = data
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
