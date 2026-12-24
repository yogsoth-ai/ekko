'use strict'

;(() => {
const PINNED_ICONS = [
  'terminal', 'terminal-powershell', 'terminal-bash', 'terminal-cmd', 'terminal-linux', 'terminal-tmux',
  'code', 'beaker', 'bug', 'rocket', 'sparkle', 'hubot', 'copilot', 'robot', 'chip', 'circuit-board',
  'star-full', 'music', 'compass', 'database', 'flame', 'gear', 'globe', 'heart', 'home', 'lightbulb',
  'unlock', 'mail', 'megaphone', 'package', 'plug', 'pulse', 'radio-tower', 'ruby', 'search', 'server',
  'shield', 'tag', 'telescope', 'tools', 'vm', 'watch', 'zap', 'eye', 'eye-closed', 'book', 'briefcase',
  'cloud', 'dashboard', 'debug', 'file-code', 'folder', 'git-branch', 'github-inverted', 'history',
  'inbox', 'key', 'layers', 'library', 'link', 'notebook', 'output', 'edit', 'pin', 'play', 'project',
  'remote', 'repo', 'settings-gear', 'source-control', 'refresh', 'tasklist', 'wand', 'alert', 'window',
  'comment-discussion', 'graph', 'check', 'verified',
]

function filterIcons(allIcons, query = '', showAll = false) {
  const available = Array.isArray(allIcons) ? allIcons : []
  const set = new Set(available)
  const term = String(query || '').trim().toLowerCase()
  if (term) {
    const prefix = []
    const contains = []
    for (const name of available) {
      const lower = name.toLowerCase()
      if (lower.startsWith(term)) prefix.push(name)
      else if (lower.includes(term)) contains.push(name)
    }
    return [...prefix, ...contains]
  }
  const pinned = PINNED_ICONS.filter(name => set.has(name))
  if (!showAll) return pinned.length ? pinned : available
  const pinnedSet = new Set(pinned)
  return [...pinned, ...available.filter(name => !pinnedSet.has(name))]
}

function renderIconGrid(container, allIcons, state, onSelect, doc = document) {
  const { selected = '', query = '', showAll = false, onToggleAll } = state || {}
  const list = filterIcons(allIcons, query, showAll)
  const frag = doc.createDocumentFragment()
  if (!list.length) {
    const empty = doc.createElement('small')
    empty.className = 'icon-empty'
    empty.textContent = '无匹配图标'
    frag.appendChild(empty)
  } else {
    for (const name of list) {
      const tile = doc.createElement('button')
      tile.type = 'button'
      tile.className = 'icon-tile' + (name === selected ? ' selected' : '')
      tile.title = name
      tile.setAttribute('aria-label', name)
      tile.setAttribute('aria-pressed', String(name === selected))
      tile.dataset.icon = name
      const glyph = doc.createElement('i')
      glyph.className = 'codicon codicon-' + name
      glyph.setAttribute('aria-hidden', 'true')
      tile.appendChild(glyph)
      tile.onclick = () => onSelect(name)
      frag.appendChild(tile)
    }
  }
  if (!String(query || '').trim() && Array.isArray(allIcons) && allIcons.length > list.length && onToggleAll) {
    const more = doc.createElement('button')
    more.type = 'button'
    more.className = 'icon-more'
    more.textContent = '展开全部 ' + allIcons.length + ' 个图标'
    more.onclick = () => onToggleAll(true)
    frag.appendChild(more)
  } else if (!String(query || '').trim() && showAll && onToggleAll) {
    const less = doc.createElement('button')
    less.type = 'button'
    less.className = 'icon-more'
    less.textContent = '仅看常用终端图标'
    less.onclick = () => onToggleAll(false)
    frag.appendChild(less)
  }
  container.replaceChildren(frag)
  return list
}

const api = { PINNED_ICONS, filterIcons, renderIconGrid }
if (typeof module !== 'undefined') module.exports = api
if (typeof window !== 'undefined') window.ekkoIconPicker = api
})()
