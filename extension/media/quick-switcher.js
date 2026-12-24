'use strict'

;(() => {
  function rank(name, query) {
    const text = name.toLowerCase()
    if (!query || text === query) return 0
    if (text.startsWith(query)) return 1
    if (text.includes(query)) return 2
    let offset = 0
    for (const char of query) {
      const index = text.indexOf(char, offset)
      if (index < 0) return Infinity
      offset = index + char.length
    }
    return 3
  }

  function quickItems(query, agents, rows) {
    const q = query.trim().toLowerCase()
    const items = []
    for (const { name, id } of agents) {
      const score = rank(name, q.replace(/^@/, ''))
      if (score < Infinity) items.push({ label: '打开原终端 · ' + name, action: { type: 'term', id }, score })
    }
    for (const [label, type] of [['/export · 导出频道记录', 'export'], ['/close --all · 批量关闭会话', 'closeAll']]) {
      if (label.includes(q)) items.push({ label, action: { type }, score: 4 })
    }
    const messages = []
    for (const [id, { message }] of rows) {
      const { author, body } = message
      if (q.startsWith('#') ? !('#' + id).startsWith(q) : q && !(author + ' ' + body).toLowerCase().includes(q)) continue
      const label = '#' + id + ' · ' + author + ' · ' + body.slice(0, 72).replace(/\s+/g, ' ')
      messages.push({ label, action: { type: 'jump', id }, score: q === '#' + id ? -1 : 5 })
    }
    messages.sort((a, b) => b.action.id - a.action.id)
    return items.concat(q ? messages : messages.slice(0, 8)).sort((a, b) => a.score - b.score)
  }

  const api = globalThis.EkkoDiscordian ??= {}
  if (typeof module !== 'undefined') module.exports = { quickItems }
})()
