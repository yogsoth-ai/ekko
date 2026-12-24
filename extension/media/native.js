'use strict'

;(() => {
  const $ = id => document.getElementById(id)
  const post = window.ekkoPost
  const pane = $('native')
  const terminal = $('terminal')
  let active

  function theme() {
    const style = getComputedStyle(document.body)
    const color = name => style.getPropertyValue('--vscode-' + name).trim()
    const palette = {
      background: color('terminal-background') || style.backgroundColor,
      foreground: color('terminal-foreground') || style.color,
      cursor: color('terminalCursor-foreground') || style.color
    }
    for (const key of ['Black','Red','Green','Yellow','Blue','Magenta','Cyan','White']) {
      for (const name of [key,'Bright'+key]) {
        const value = color('terminal-ansi' + name)
        if (value) palette[name[0].toLowerCase()+name.slice(1)] = value
      }
    }
    return palette
  }
  const themeChanges = new MutationObserver(() => {
    if (active) active.term.options.theme = theme()
  })
  for (const target of [document.documentElement, document.body]) {
    themeChanges.observe(target, { attributes: true, attributeFilter: ['style','class','data-vscode-theme-id'] })
  }

  function hide(notify) {
    if (!active) return
    const { id, term } = active
    active = null
    if (notify) post({ type: 'hideNative', id })
    term.dispose()
    terminal.replaceChildren()
    pane.hidden = true
    if (!$('panel').open && !$('confirm').open) $('draft').focus()
  }

  function label(agent) {
    $('terminalName').textContent = agent.name
    $('terminalState').textContent = agent.state === 'manual' ? '手动接管'
      : agent.state === 'input_guard' ? '输入保护' : '输入时暂停投递'
  }

  window.addEventListener('ekko-open', ({ detail: { id } }) => {
    const agent = window.ekkoAgents().find(a => a.id === id)
    if (!agent) return
    if (active?.id === id) return active.term.focus()
    hide(true)
    pane.hidden = false
    label(agent)
    const term = new Terminal({
      cursorBlink: true, scrollback: 1500, fontSize: 14,
      fontFamily: getComputedStyle(document.body).getPropertyValue('--vscode-editor-font-family') || 'Consolas, monospace',
      theme: theme()
    })
    const fit = new FitAddon.FitAddon()
    active = { id, term, fit, pasteImage: agent.cli === 'codex' ? '\x16' : '\x1bv' }
    term.loadAddon(fit)
    term.open(terminal)
    // Let Chromium produce one paste event with either text or an image.
    term.attachCustomKeyEventHandler(event => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return true
      const key = event.key?.toLowerCase()
      return key !== 'v' && !(key === 'c' && term.hasSelection())
    })
    fit.fit()
    post({ type: 'openNative', id, cols: term.cols, rows: term.rows })
    term.onResize(({ cols, rows }) => {
      if (active?.term === term) post({ type: 'nativeResize', id, cols, rows })
    })
    term.onData(data => {
      if (active?.term === term) post({ type: 'nativeInput', id, data })
    })
    term.focus()
  })

  new ResizeObserver(() => {
    if (terminal.clientWidth && terminal.clientHeight) active?.fit.fit()
  }).observe(terminal)

  $('hideNative').onclick = () => hide(true)
  $('showOriginal').onclick = () => {
    if (active) post({ type: 'term', id: active.id })
  }

  function notice(message, target) {
    const inForm = target === $('prompt')
    $(inForm ? 'problem' : 'error').textContent = message
    $(inForm ? 'problem' : 'notice').hidden = false
  }

  function pathsFrom(transfer) {
    for (const name of ['ResourceURLs', 'CodeFiles']) {
      const json = transfer.getData(name)
      if (!json) continue
      try {
        const paths = JSON.parse(json)
        if (Array.isArray(paths) && paths.length) return paths
      } catch {}
    }
    const files = Array.from(transfer.files)
    if (files.length && files.every(file => file.path)) return files.map(file => file.path)
    const text = transfer.getData('text/uri-list') || transfer.getData('text/plain')
    return text.split(/\r?\n/).filter(s => s && !s.startsWith('#')).map(s => s.replace(/^"(.*)"$/, '$1'))
  }

  $('pickFile').onclick = () => post({ type: 'pick', destination: 'draft', folder: false })
  $('pickFolder').onclick = () => post({ type: 'pick', destination: 'draft', folder: true })
  $('pasteImage').onclick = () => post({ type: 'clipboard', destination: 'draft' })

  for (const target of [$('draft'), $('prompt'), terminal]) {
    const destination = target.id
    const native = target === terminal
    target.addEventListener('dragover', event => {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    })
    target.addEventListener('drop', event => {
      const d = event.dataTransfer
      const paths = pathsFrom(d)
      const valid = paths.length && paths.every(p => typeof p === 'string' && /^(file:|[a-z]:[\\/]|\\\\)/i.test(p))
      if (!valid && !d.files.length && !d.types.includes('Files')) return
      event.preventDefault()
      event.stopPropagation()
      if (native && !active) return
      const id = native ? active.id : undefined
      if (valid) return post({ type: 'drop', paths, destination, id })
      notice('系统未提供完整路径，请在选择器中确认文件或目录。', target)
      const folder = Array.from(d.items).some(item => item.webkitGetAsEntry?.()?.isDirectory)
      post({ type: 'pick', folder, destination, id })
    })
    target.addEventListener('keydown', event => {
      if (event.isComposing || !event.altKey || event.ctrlKey || event.shiftKey || event.key.toLowerCase() !== 'v') return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (!native) post({ type: 'clipboard', destination })
      else if (active) post({ type: 'nativeInput', id: active.id, data: active.pasteImage })
    }, true)
    target.addEventListener('paste', event => {
      const transfer = event.clipboardData
      if (!transfer) return
      // Chromium exposes neither files nor types for Windows PNG without CF_DIB.
      if (event.isTrusted && navigator.platform === 'Win32' && !transfer.types.length && !transfer.files.length) {
        event.preventDefault()
        event.stopPropagation()
        if (native && !active) return
        post({ type: 'clipboard', destination, pngOnly: true, id: native ? active.id : undefined })
        return
      }
      const image = Array.from(transfer.files).find(file => file.type === 'image/png')
      if (!image) return
      event.preventDefault()
      event.stopPropagation()
      if (native) {
        if (active) post({ type: 'nativeInput', id: active.id, data: active.pasteImage })
        return
      }
      if (image.size > 16 * 1024 * 1024) return notice('请粘贴不超过 16 MiB 的图片', target)
      const reader = new FileReader()
      reader.onload = () => post({ type: 'image', destination, png: reader.result.split(',')[1] })
      reader.onerror = () => notice('无法读取剪贴板图片', target)
      reader.readAsDataURL(image)
    }, true)
  }

  window.addEventListener('message', ({ data }) => {
    if (data.type === 'insertPaths') {
      const target = data.destination === 'prompt' ? $('prompt') : $('draft')
      if (target === $('prompt') && !$('panel').open) return
      const { value, selectionStart: start, selectionEnd: end } = target
      const prefix = /\S$/.test(value.slice(0, start)) ? ' ' : ''
      const suffix = /^\S/.test(value.slice(end)) ? ' ' : ''
      target.setRangeText(prefix + data.text + suffix, start, end, 'end')
      target.focus()
      target.dispatchEvent(new Event('input', { bubbles: true }))
      return
    }
    if (!active) return
    if (data.type === 'state') {
      const agent = data.agents.find(a => a.id === active.id)
      return agent ? label(agent) : hide(true)
    }
    if (data.id !== active.id) return
    if (data.type === 'nativeClosed') hide(false)
    if (data.type === 'nativeOutput' || data.type === 'nativeSnapshot') active.term.write(data.data)
  })
})()
