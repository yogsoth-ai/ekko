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

  function switcher({ rows, post, jump }) {
    const dialog = document.createElement('dialog')
    dialog.className = 'ekko-switch'
    dialog.setAttribute('aria-label', '快速切换')
    const input = document.createElement('input')
    input.placeholder = '搜索成员、消息、#编号或 /命令'
    input.setAttribute('aria-label', input.placeholder)
    input.setAttribute('role', 'combobox')
    input.setAttribute('aria-controls', 'ekko-results')
    input.setAttribute('aria-expanded', 'true')
    input.autocomplete = 'off'
    input.spellcheck = false
    const list = document.createElement('div')
    list.id = 'ekko-results'
    list.setAttribute('role', 'listbox')
    const dismiss = document.createElement('button')
    dismiss.textContent = '取消'
    dismiss.onclick = () => dialog.close()
    dialog.append(input, dismiss, list)
    document.body.append(dialog)

    function show(modal) {
      const draft = document.activeElement
      if (draft instanceof HTMLTextAreaElement) {
        const { value, selectionStart, selectionEnd, selectionDirection, scrollTop } = draft
        draft.addEventListener('focus', () => {
          if (draft.value !== value) return
          draft.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
          draft.scrollTop = scrollTop
        }, { once: true })
      }
      modal.showModal()
    }

    function confirmClose() {
      const confirm = document.createElement('dialog')
      const cancel = document.createElement('button')
      const proceed = document.createElement('button')
      confirm.setAttribute('aria-label', '批量关闭会话')
      cancel.textContent = '取消'
      cancel.onclick = () => confirm.close()
      proceed.className = 'primary'
      proceed.textContent = '确认关闭'
      proceed.onclick = () => {
        confirm.close()
        post({ type: 'closeAll' })
      }
      const actions = document.createElement('div')
      actions.className = 'buttons'
      actions.append(cancel, proceed)
      confirm.append('关闭所有可关闭的会话？受保护的终端将保留。', actions)
      confirm.onclose = () => confirm.remove()
      document.body.append(confirm)
      show(confirm)
    }

    let selected = 0
    function select(index) {
      if (!list.children.length) return
      list.children[selected]?.setAttribute('aria-selected', 'false')
      selected = (index + list.children.length) % list.children.length
      const option = list.children[selected]
      option.setAttribute('aria-selected', 'true')
      input.setAttribute('aria-activedescendant', option.id)
      option.scrollIntoView({ block: 'nearest' })
    }
    function render() {
      const items = quickItems(input.value, window.ekkoAgents(), rows)
      input.removeAttribute('aria-activedescendant')
      list.replaceChildren(...items.map(({ label, action }, index) => {
        const option = document.createElement('button')
        option.textContent = option.title = label
        option.id = 'ekko-option-' + index
        option.tabIndex = -1
        option.setAttribute('role', 'option')
        option.onclick = () => {
          dialog.close()
          if (action.type === 'jump') return jump(action.id)
          if (action.type === 'closeAll') return confirmClose()
          post(action)
        }
        return option
      }))
      if (!items.length) list.textContent = '没有匹配项'
      select(0)
    }
    input.oninput = render
    input.onkeydown = event => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'ArrowUp') select(selected - 1)
      else if (event.key === 'ArrowDown') select(selected + 1)
      else if (event.key === 'Enter') list.children[selected]?.click()
      else return
      event.preventDefault()
    }

    function open() {
      if (document.querySelector('dialog[open]') || window.ekkoPalette?.state().composing) return
      input.value = ''
      show(dialog)
      render()
      input.focus()
    }
    const trigger = document.createElement('button')
    trigger.textContent = 'Ctrl+K'
    trigger.title = '快速切换成员、消息与命令'
    trigger.onclick = open
    document.querySelector('#chat .bar').append(trigger)
    document.addEventListener('keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      event.preventDefault()
      open()
    })
  }

  const api = globalThis.EkkoDiscordian ??= {}
  api.switcher = switcher
  if (typeof module !== 'undefined') module.exports = { quickItems }
})()
