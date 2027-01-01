import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { lstatSync, mkdirSync, unlinkSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

// Outside an extension window, Linux shells in the same physical directory share one host.
export function directoryScope(cwd) {
  const hash = createHash('sha256').update(cwd).digest('hex').slice(0, 32)
  return hash.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

// A short absolute path works across terminals with different cwd, TMPDIR and XDG_RUNTIME_DIR.
function socketDirectory() {
  const uid = process.getuid()
  const path = '/tmp/ekko-' + uid
  try {
    mkdirSync(path, { mode: 0o700 })
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  }
  const dir = lstatSync(path)
  if (!dir.isDirectory() || dir.uid !== uid || (dir.mode & 0o077)) {
    throw Error('Expected a private directory owned by the current user: ' + path)
  }
  return path
}

function pipe(kind, workspace, id = '') {
  if (!uuid.test(workspace)) throw Error('Open a new integrated terminal in a VS Code workspace with Ekko enabled')
  const key = JSON.stringify([homedir(), workspace.toLowerCase(), id.toLowerCase()])
  const hash = createHash('sha256').update(key).digest('hex')
  if (process.platform === 'win32') return '\\\\.\\pipe\\ekko-' + kind + '-' + hash
  return socketDirectory() + '/' + kind + '-' + hash.slice(0, 40)
}

export function pipeFor(workspace, id, kind = 'session') {
  if (typeof id !== 'string' || !uuid.test(id)) throw Error('Expected a session UUID, got: ' + id)
  return pipe(kind, workspace, id)
}

export function workspacePipe(workspace) {
  return pipe('workspace', workspace)
}

export const ownerPipe = id => pipe('owner', id)

// A SIGKILL leaves a Unix socket behind. Never unlink a live listener or a replacement.
export async function listenLocal(server, address, signal) {
  if (process.platform === 'linux') {
    const before = lstatSync(address, { throwIfNoEntry: false })
    if (before?.isSocket()) {
      const socket = connect(address)
      try {
        await once(socket, 'connect', { signal })
      } catch (err) {
        const after = lstatSync(address, { throwIfNoEntry: false })
        if (err.code === 'ECONNREFUSED' && after?.ino === before.ino && after.dev === before.dev) {
          unlinkSync(address)
        } else if (err.code !== 'ENOENT') throw err
      } finally {
        socket.destroy()
      }
    }
  }
  signal?.throwIfAborted()
  await once(server.listen(address), 'listening', { signal })
}

export async function readReply(socket) {
  socket.setEncoding('utf8')
  let body = ''
  for await (const chunk of socket.iterator({ destroyOnReturn: false })) {
    body += chunk
    if (body.endsWith('\n')) break
  }
  if (!body) throw Error('Session disconnected before replying')
  const { reply, error } = JSON.parse(body)
  if (error) throw Error(error)
  return reply
}

export function request(pipe, payload, signal) {
  // Windows named pipes cannot half-close. Keep the pipe open for the reply.
  const socket = connect({ path: pipe, signal }, () => socket.write(JSON.stringify(payload) + '\n'))
  return readReply(socket)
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
