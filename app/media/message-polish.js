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

  function button(label, className, action) {
    const node = document.createElement('button')
    node.type = 'button'
    node.textContent = label
    node.className = className
    node.onclick = action
    return node
  }

  function thumbnail(base, name) {
    const image = document.createElement('img')
    image.alt = ''
    image.loading = 'lazy'
    image.src = base + '/' + encodeURIComponent(name)
    const card = button(name, 'ekko-thumbnail', () => {
      const dialog = document.createElement('dialog')
      dialog.className = 'ekko-lightbox'
      dialog.setAttribute('aria-label', name)
      const full = document.createElement('img')
      full.alt = name
      full.src = image.src
      dialog.append(button('关闭预览', '', () => dialog.close()), full)
      dialog.onclose = () => dialog.remove()
      document.body.append(dialog)
      dialog.showModal()
    })
    image.onerror = () => card.remove()
    card.prepend(image)
    return card
  }

  function attachmentRoot(base) {
    if (!base || !URL.canParse(base)) return null
    const url = new URL(base)
    if (url.search || url.hash || url.username || url.password || !url.pathname.endsWith('/channel/attachments')) return null
    if (url.protocol === 'https:' && url.hostname.endsWith('.vscode-resource.vscode-cdn.net')) return url.href
    if (url.protocol === 'file:' && !url.host && location.protocol === 'file:') return url.href
    return null
  }

  function mount({ rows, post, attachmentBase }) {
    const base = attachmentRoot(attachmentBase)
    const feed = document.getElementById('feed')
    let user
    let highlighted
    let timeout
    function jump(id) {
      const node = rows.get(id)?.node
      if (!node) return
      highlighted?.classList.remove('ekko-jump')
      clearTimeout(timeout)
      highlighted = node
      node.classList.add('ekko-jump')
      node.scrollIntoView({ block: 'center' })
      timeout = setTimeout(() => node.classList.remove('ekko-jump'), 1800)
    }
    api.switcher({ rows, post, jump })

    const pending = new Map()
    function preview(quote, target) {
      quote.disabled = false
      quote.firstElementChild.textContent = target.author + ' · ' + target.body.slice(0, 90).replace(/\s+/g, ' ')
    }

    function decorate(message) {
      if (pending.has(message.id)) {
        for (const quote of pending.get(message.id)) preview(quote, message)
        pending.delete(message.id)
      }
      const node = rows.get(message.id)?.node
      if (!node) return
      const body = node.querySelector('p')
      if (node.dataset.polished) {
        // chat.js replaces only the receipt row on status changes.
        if (node.querySelector('.ekko-fold') && !shouldFold(message, user)) {
          body.classList.remove('ekko-folded')
          node.querySelector('.ekko-fold').remove()
        }
        return
      }
      node.dataset.polished = 'true'
      const id = replyId(message)
      if (id && id !== message.id) {
        const target = rows.get(id)?.message
        const quote = button('↩ #' + id, 'ekko-quote', () => jump(id))
        quote.append(document.createElement('span'))
        if (target) preview(quote, target)
        else {
          quote.disabled = true
          quote.firstElementChild.textContent = '加载更早的消息后可跳转'
          if (!pending.has(id)) pending.set(id, [])
          pending.get(id).push(quote)
        }
        body.before(quote)
      }
      if (base) for (const name of attachmentNames(message)) node.lastElementChild.before(thumbnail(base, name))
      if (!shouldFold(message, user)) return
      const toggle = button('', 'ekko-fold', () => setExpanded(body.classList.contains('ekko-folded')))
      function setExpanded(expanded) {
        body.classList.toggle('ekko-folded', !expanded)
        toggle.setAttribute('aria-expanded', String(expanded))
        toggle.textContent = expanded ? '收起长消息' : '展开完整消息 · ' + message.body.length + ' 字符'
      }
      setExpanded(false)
      body.after(toggle)
    }

    // Register after the chat renderer so rows already includes the incoming page.
    window.addEventListener('message', ({ data }) => {
      if (data.type === 'themeTokens') return applyThemeTokens(document.documentElement, data.variables)
      if (data.type !== 'history' && data.type !== 'state') return
      if (data.type === 'state') user = data.user
      const follow = data.type === 'state' && feed.scrollHeight - feed.clientHeight - feed.scrollTop <= 12
      const height = feed.scrollHeight
      for (const message of data.messages) decorate(message)
      if (follow) feed.scrollTop = feed.scrollHeight
      else if (data.type === 'history') feed.scrollTop += feed.scrollHeight - height
    })
  }

  const api = globalThis.EkkoDiscordian ??= {}
  api.mount = mount
  api.applyThemeTokens = applyThemeTokens
  if (typeof module !== 'undefined') module.exports = { applyThemeTokens, replyId, attachmentNames, shouldFold }
})()
