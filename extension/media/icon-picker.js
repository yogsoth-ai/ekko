'use strict'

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

const api = { PINNED_ICONS, filterIcons }
if (typeof module !== 'undefined') module.exports = api
if (typeof window !== 'undefined') window.ekkoIconPicker = api
