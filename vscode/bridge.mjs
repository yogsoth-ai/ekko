import { connect } from 'node:net'
import { createInterface } from 'node:readline'

export function attach(bridge, sessionId, ask, onClose) {
  const socket = connect(bridge)
  socket.on('error', () => socket.destroy())
  if (onClose) socket.once('close', onClose)
  socket.write(JSON.stringify({ sessionId }) + '\n')
  const input = createInterface({ input: socket })
  input.on('error', () => socket.destroy())
  input.on('line', async line => {
    try {
      const { text } = JSON.parse(line)
      const reply = await ask(text)
      if (!reply?.trim()) throw Error('Agent returned no text')
      socket.write(JSON.stringify({ reply }) + '\n')
    } catch (err) {
      socket.write(JSON.stringify({ error: err.message }) + '\n')
    }
  })
  return socket
}
