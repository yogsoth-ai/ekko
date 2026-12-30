import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function pipe(kind, workspace, id = '') {
  if (!uuid.test(workspace)) throw Error('Open a new integrated terminal in a VS Code workspace with Ekko enabled')
  const key = JSON.stringify([homedir(), workspace.toLowerCase(), id.toLowerCase()])
  return '\\\\.\\pipe\\ekko-' + kind + '-' + createHash('sha256').update(key).digest('hex')
}

export function pipeFor(workspace, id, kind = 'session') {
  if (typeof id !== 'string' || !uuid.test(id)) throw Error('Expected a session UUID, got: ' + id)
  return pipe(kind, workspace, id)
}

export function workspacePipe(workspace) {
  return pipe('workspace', workspace)
}

// One live native session can belong to only one window, even with overlapping roots.
export const ownerPipe = id => pipe('owner', id)

export function claimSession(id, scope) {
  return createServer(socket => {
    socket.on('error', () => socket.destroy())
    socket.end(JSON.stringify({ reply: scope }))
  }).listen(ownerPipe(id))
}

export function requests(handle) {
  return createServer(socket => {
    socket.on('error', () => socket.destroy())
    const input = createInterface({ input: socket })
    input.on('error', () => socket.destroy())
    input.once('line', async line => {
      input.close()
      socket.resume()
      try {
        await handle(JSON.parse(line), socket)
      } catch (error) {
        socket.end(JSON.stringify({ error: error.message }))
      }
    })
  })
}
