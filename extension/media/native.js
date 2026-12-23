'use strict'

;(() => {
  const $ = id => document.getElementById(id)
  const post = window.ekkoPost
  const pane = $('native')
  const terminal = $('terminal')
  let active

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
    $('terminalState').textContent = agent.state === 'manual' ? '手动接管' : '输入即接管'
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
      theme: { background: '#101317', foreground: '#e2e8ef', cursor: '#81e4c2' }
    })
    const fit = new FitAddon.FitAddon()
    active = { id, term, fit }
    term.loadAddon(fit)
    term.open(terminal)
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
  window.addEventListener('message', ({ data }) => {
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
