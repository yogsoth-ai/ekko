'use strict'

const vscode = acquireVsCodeApi()
const $ = id => document.getElementById(id)
const clock = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hour12: false })
const feed = $('feed')
const log = $('log')

function el(tag, text, className = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

function badge(name) {
  const provider = name.split(' ')[0]
  const icon = el('span', { Codex: '›_', Claude: '✳', Pi: 'π' }[provider], 'badge')
  icon.setAttribute('aria-hidden', 'true')
  return icon
}

function tint(name) {
  return name.startsWith('Codex') ? 'tint-0' : name.startsWith('Claude') ? 'tint-1' : 'tint-2'
}

function member({ id, name, outbound }) {
  const row = el('div', '', 'row ' + tint(name))
  row.title = outbound ? id + '\n' + outbound : id
  const label = el('div', '', 'member')
  label.append(badge(name), el('strong', name))
  row.append(label)
  if (outbound) row.append(el('small', '仅发起'))
  return row
}

function message({ id, stamp, author, to, body }) {
  const item = el('article', '', tint(author))
  item.dataset.id = id
  const meta = el('div', '', 'metadata')
  const time = el('time', clock.format(stamp))
  time.dateTime = new Date(stamp).toISOString()
  meta.append(badge(author), el('b', author), time)
  const text = el('p', '')
  for (const name of to) text.append(el('mark', '@' + name, 'mention ' + tint(name)), ' ')
  text.append(body)
  item.append(meta, text)
  return item
}

window.addEventListener('message', ({ data }) => {
  if (data?.type !== 'state') return
  const { agents, messages, project } = data
  $('project').textContent = project
  $('status').textContent = '实时同步'
  $('count').textContent = agents.length
  $('roster').replaceChildren(...agents.map(member))
  if (!agents.length) $('roster').append(el('small', '暂无会话'))

  // Preserve selection, scroll position and screen reader history on each update.
  const follow = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40
  $('empty').hidden = messages.length > 0
  while (log.firstChild && log.firstChild.dataset.id !== messages[0]?.id) log.firstChild.remove()
  for (const row of messages.slice(log.childElementCount)) log.append(message(row))
  if (follow) feed.scrollTop = feed.scrollHeight
})

vscode.postMessage({ type: 'ready' })
