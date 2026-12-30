'use strict'

const vscode = acquireVsCodeApi()
const $ = id => document.getElementById(id)
const clock = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hour12: false })
const feed = $('feed')
const log = $('log')
const draft = $('draft')
const highlight = $('draftHighlight')
const picker = $('picker')
const { renderHighlighted } = window.ekkoHighlight
let roster = [], pending, choice = 0, composing = false

function el(tag, text, className = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

function badge(name) {
  const provider = name.split(' ')[0]
  const icon = el('span', { Codex: '›_', Claude: '✳', Pi: 'π', user: '', Ekko: '!' }[provider], 'badge')
  icon.setAttribute('aria-hidden', 'true')
  return icon
}

function tint(name) {
  if (name === 'user') return 'tint-3'
  if (name === 'Ekko') return 'tint-4'
  return name.startsWith('Codex') ? 'tint-0' : name.startsWith('Claude') ? 'tint-1' : 'tint-2'
}

function member({ id, name, outbound }) {
  const row = el('div', '', 'row ' + tint(name))
  row.title = outbound ? id + '\n' + outbound : id
  const label = el('button', '', 'member')
  label.disabled = !!outbound
  label.onclick = () => insert(id)
  label.append(badge(name), el('strong', name))
  row.append(label)
  if (outbound) row.append(el('small', '仅发起'))
  return row
}

function message({ id, stamp, author, to, body, broadcast, failed, mine, toUser }) {
  const item = el('article', '', mine ? 'tint-3 me' : tint(author))
  item.dataset.id = id
  const meta = el('div', '', 'metadata')
  const time = el('time', clock.format(stamp))
  time.dateTime = new Date(stamp).toISOString()
  meta.append(badge(mine ? 'user' : author), el('b', author), time)
  const text = el('p', '')
  if (mine) {
    const audience = el('small', (broadcast ? '广播' : '定向') + ' · ' + to.length)
    audience.title = to.join('、')
    meta.append(audience)
  } else {
    if (failed) meta.append(el('small', '发送失败'))
    for (const name of to) text.append(el('mark', '@' + name, 'mention ' + tint(toUser ? 'user' : name)), ' ')
  }
  text.append(renderHighlighted(body, document))
  item.append(meta, text)
  return item
}

function updateAudience() {
  let route, error
  try { route = recipients(draft.value, roster) } catch (err) { error = err.message }
  $('hint').textContent = error || (route.broadcast ? '广播' : '定向') + ' · ' + route.to.length + ' 人'
  $('hint').classList.toggle('error', !!error)
  $('go').disabled = !route || !draft.value.trim() || pending !== undefined || composing
  return route
}

function token() {
  const left = draft.value.slice(0, draft.selectionStart)
  return left.match(/(?:^|[\s,，、])([@＠][\w·-]*)$/u)?.[1] || ''
}

function insert(id) {
  const agent = roster.find(a => a.id === id)
  const start = draft.selectionStart - token().length
  const prefix = start && !/\s/.test(draft.value[start - 1]) ? ' ' : ''
  draft.setRangeText(prefix + '@' + (agent ? agent.name.replaceAll(' ', '') + ' ' : ''), start, draft.selectionEnd, 'end')
  draft.focus()
  draft.dispatchEvent(new Event('input'))
}

function choose(index) {
  const buttons = Array.from(picker.children)
  choice = (index + buttons.length) % buttons.length
  buttons.forEach((b, i) => b.setAttribute('aria-selected', i === choice))
  buttons[choice].scrollIntoView({ block: 'nearest' })
}

function complete() {
  const at = token()
  const key = at.slice(1).toLowerCase()
  const choices = at && !composing && document.activeElement === draft
    ? roster.filter(a => !a.outbound && a.name.replaceAll(' ', '').toLowerCase().includes(key)) : []
  picker.hidden = !choices.length
  picker.replaceChildren(...choices.map(agent => {
    const option = el('button', '', tint(agent.name))
    option.setAttribute('role', 'option')
    option.append(badge(agent.name), el('span', agent.name))
    option.onmousedown = e => e.preventDefault()
    option.onclick = () => insert(agent.id)
    return option
  }))
  if (choices.length) choose(0)
}

function syncScroll() {
  highlight.scrollTop = draft.scrollTop
  highlight.scrollLeft = draft.scrollLeft
}

function updateDraft() {
  const text = draft.value
  highlight.replaceChildren(renderHighlighted(text.endsWith('\n') ? text + ' ' : text, document))
  syncScroll()
  vscode.setState({ draft: text })
  updateAudience()
  complete()
}

function send() {
  const route = updateAudience()
  if ($('go').disabled) return
  pending = draft.value
  picker.hidden = true
  $('go').disabled = true
  vscode.postMessage({ type: 'send', text: pending, to: route.to })
  draft.focus()
}

$('go').onclick = send
$('rename').onclick = () => vscode.postMessage({ type: 'rename' })
$('at').onclick = () => insert()
draft.oninput = updateDraft
draft.onscroll = syncScroll
draft.onclick = complete
draft.onblur = () => { picker.hidden = true }
draft.oncompositionstart = () => { composing = true; picker.hidden = true; updateAudience() }
draft.oncompositionend = () => { composing = false; updateDraft() }
draft.onkeydown = event => {
  if (composing || event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter' && event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
    event.preventDefault()
    if (!event.repeat) send()
  } else if (!picker.hidden) {
    if (event.key === 'Tab' && !event.shiftKey) picker.children[choice].click()
    else if (event.key === 'Escape') picker.hidden = true
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') choose(choice + (event.key === 'ArrowDown' ? 1 : -1))
    else return
    event.preventDefault()
  }
}

window.addEventListener('message', ({ data }) => {
  if (data?.type === 'accepted' || data?.type === 'rejected') {
    if (data.type === 'accepted' && draft.value === pending) draft.value = ''
    pending = undefined
    updateDraft()
    if (data.type === 'rejected') $('hint').textContent = data.error
    return
  }
  if (data?.type !== 'state') return
  const { agents, messages, project } = data
  roster = agents
  updateAudience()
  if (!picker.hidden) complete()
  $('project').textContent = project
  $('username').textContent = data.username || 'user'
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

draft.value = vscode.getState()?.draft || ''
updateDraft()
vscode.postMessage({ type: 'ready' })
