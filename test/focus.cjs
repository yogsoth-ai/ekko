const assert = require('node:assert/strict')
const { once } = require('node:events')
const { readFileSync } = require('node:fs')

// Only the isolated, hidden --focus test window exposes a loopback DevTools endpoint.
module.exports = async function checkFocus(portFile, openChat) {
  const port = readFileSync(portFile, 'utf8').split('\n')[0].trim()
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
  const workbench = pages.find(p => p.type === 'page' && p.url.includes('workbench'))
  const socket = new WebSocket(workbench.webSocketDebuggerUrl)
  let id = 0
  async function call(method, params) {
    socket.send(JSON.stringify({ id: ++id, method, params }))
    for (;;) {
      const [event] = await once(socket, 'message', { signal: AbortSignal.timeout(5000) })
      const reply = JSON.parse(event.data)
      if (reply.id !== id) continue
      assert.ifError(reply.error)
      assert.ifError(reply.result.exceptionDetails)
      return reply.result.result?.value
    }
  }
  const run = expression => call('Runtime.evaluate', { expression, returnByValue: true })
  try {
    await once(socket, 'open')
    await call('Emulation.setFocusEmulationEnabled', { enabled: true })
    // activeTerminal stays unchanged even while a button holds keyboard focus.
    await run(`const input = document.activeElement
      let lostFocus = false
      input.addEventListener('blur', () => lostFocus = true, { once: true })`)
    assert.ok(await run("document.hasFocus() && input.matches('.xterm-helper-textarea')"),
      'Terminal input did not have focus at the start')
    // Start a composition in the disposable PowerShell terminal. Never commit it.
    await call('Input.imeSetComposition', { text: 'taihao', selectionStart: 6, selectionEnd: 6 })
    const anchor = `(() => {
      const r = input.getBoundingClientRect()
      if (lostFocus || !document.hasFocus() || input !== document.activeElement ||
          !document.querySelector('.composition-view.active')?.textContent.includes('taihao') ||
          !r.width || !r.height || r.top <= 0) return null
      return [r.left, r.top]
    })()`
    const before = await run(anchor)
    assert.ok(before, 'No active terminal composition')
    await openChat()
    assert.deepEqual(await run(anchor), before, 'Opening the channel disturbed terminal input')
    await call('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  } finally {
    socket.close()
  }
}
