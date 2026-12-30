import { attach } from './bridge.mjs'

export default function ekko(pi) {
  let socket, pending
  pi.on('session_start', (_event, ctx) => {
    const id = ctx.sessionManager.getSessionId()
    socket = attach(process.env.EKKO_BRIDGE, id, text => new Promise((resolve, reject) => {
      if (!ctx.isIdle()) return reject(Error('Pi is busy. Try again after this turn.'))
      pending = { resolve, reject }
      pi.sendMessage({ customType: 'ekko', content: text, display: true }, { triggerTurn: true })
    }))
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

  pi.on('session_shutdown', () => socket?.destroy())
}
