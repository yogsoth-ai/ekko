import { attach } from './bridge.mjs'
import { pipeFor, requests } from './pipe.mjs'

export default function ekko(pi) {
  let socket, pending, listener
  pi.on('session_start', (_event, ctx) => {
    const id = ctx.sessionManager.getSessionId()
    const ask = text => new Promise((resolve, reject) => {
      if (!ctx.isIdle()) return reject(Error('Pi is busy. Try again after this turn.'))
      pending = { resolve, reject }
      pi.sendMessage({ customType: 'ekko', content: text, display: true }, { triggerTurn: true })
    })
    if (process.env.EKKO_BRIDGE) {
      socket = attach(process.env, id, ask)
    } else if (process.env.EKKO_WORKSPACE_ID) {
      listener = requests(async ({ info, text }, client) => {
        if (!info && (typeof text !== 'string' || !text.trim())) throw Error('Empty message')
        const reply = info ? ctx.cwd : await ask(text)
        client.end(JSON.stringify({ reply }))
      })
      listener.on('error', err => ctx.ui.notify(err.message, 'error'))
      listener.listen(pipeFor(process.env.EKKO_WORKSPACE_ID, id, 'pi'))
    }
  })

  pi.on('message_end', ({ message }) => {
    if (!pending) return
    if (message.role === 'user') {
      pending.reject(Error('Pi received a separate user message'))
      pending = undefined
    } else if (message.role === 'assistant') {
      pending.answer = message
    }
  })

  pi.on('agent_settled', () => {
    if (!pending) return
    const { answer, resolve, reject } = pending
    pending = undefined
    if (answer?.errorMessage || answer?.stopReason === 'aborted') reject(Error(answer.errorMessage || 'Pi interrupted'))
    else resolve(answer?.content.filter(part => part.type === 'text').map(part => part.text).join(''))
  })

  pi.on('session_shutdown', () => {
    pending?.reject(Error('Pi session closed'))
    pending = undefined
    listener?.close()
    socket?.destroy()
  })
}
