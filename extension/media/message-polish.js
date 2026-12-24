'use strict'

;(() => {
  const tokens = ['heading', 'bold', 'italic', 'raw', 'quote', 'list', 'link', 'keyword', 'string', 'comment', 'number']

  function applyThemeTokens(root, variables) {
    for (const kind of tokens) {
      const key = '--ekko-hl-' + kind
      const color = variables && Object.hasOwn(variables, key) && variables[key]
      if (typeof color === 'string' && /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)) {
        root.style.setProperty(key, color)
      } else root.style.removeProperty(key)
    }
  }

  function replyId({ replyTo, body }) {
    const target = replyTo ?? /^(?:>[ \t]*(?:↩[ \t]*)?(?:回复[ \t]*)?|回复[ \t]*)#([1-9]\d*)(?=$|[\s:：])/.exec(body)?.[1]
    if (!/^[1-9]\d*$/.test(target) || !Number.isSafeInteger(Number(target))) return null
    return Number(target)
  }

  function attachmentNames({ body = '', attachments = [] }) {
    const names = new Set()
    function add(path) {
      if (typeof path !== 'string') return
      const local = path.replaceAll('\\', '/')
      if (local.includes('..') || local.includes('//') || /[%?#\x00-\x1f]/.test(local)) return
      const match = /^(?:(?:[a-z]:)?\/|\.\/)?(?:[^/:*?"<>|]+\/)*channel\/attachments\/([^/:*?"<>|]+\.png)$/i.exec(local)
      if (!match || /^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(match[1])) return
      names.add(match[1])
    }
    for (const part of body.matchAll(/"([^"\r\n]+)"|'([^'\r\n]+)'|[^\s"'<>(),;，。；、\x60]+/g)) {
      add(part[1] ?? part[2] ?? part[0])
    }
    if (Array.isArray(attachments)) for (const file of attachments) add(file?.path ?? file)
    return [...names]
  }

  function shouldFold(message, user) {
    const { author, sender, body, kind, deliveries, attachments } = message
    if (!user || !author || author === user || sender === 'human' || kind === 'question' || kind === 'all') return false
    if (deliveries?.some(d => d.status === 'failed') || attachments?.length || /channel[\\/]attachments[\\/]/i.test(body)) return false
    return body.length >= 1000 || body.split('\n', 6).length >= 6
  }

  const api = globalThis.EkkoDiscordian ??= {}
  api.applyThemeTokens = applyThemeTokens
  if (typeof module !== 'undefined') module.exports = { applyThemeTokens, replyId, attachmentNames, shouldFold }
})()
