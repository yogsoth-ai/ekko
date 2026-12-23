'use strict'

;(() => {
  const vscode = acquireVsCodeApi()
  const post = window.ekkoPost = message => vscode.postMessage(message)
  const $ = id => document.getElementById(id)
  let room
  window.ekkoAgents = () => room?.agents || []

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
    $('channel').textContent = room.project.split(/[\\/]/).filter(Boolean).at(-1)
    $('log').replaceChildren(...room.messages.map(renderMessage))
    $('empty').hidden = room.messages.length > 0
    $('empty').textContent = '暂无频道消息'
    $('feed').scrollTop = $('feed').scrollHeight
  })

  post({ type: 'ready' })
})()
