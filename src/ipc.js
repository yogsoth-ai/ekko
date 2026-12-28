const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const os = require('node:os')
const { once } = require('node:events')

const directory = path.join(os.homedir(), '.lxxii', 'ekko')
const win = process.platform === 'win32'
const pipe = id => win ? '\\\\.\\pipe\\lxxii-ekko-' + id : path.join(directory, id + '.sock')

function workspaceKey({ workspaceFile, workspaceFolders }, id) {
  const uri = workspaceFile ?? workspaceFolders?.[0]?.uri
  if (uri?.scheme !== 'file') return id
  const file = fs.realpathSync.native(uri.fsPath)
  return win ? file.toLowerCase() : file
}

function read(socket, receive) {
  let input = ''
  socket.setEncoding('utf8')
  socket.setTimeout(30000, () => socket.destroy(new Error('Ekko timed out. Check delivery before retrying.')))
  socket.on('data', function chunk(data) {
    input += data
    if (input.length > 256 * 1024) return socket.destroy()
    if (!input.includes('\n')) return
    socket.off('data', chunk)
    try { receive(JSON.parse(input)) } catch { socket.destroy() }
  })
}

async function listen(endpoint, handle) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = path.join(directory, process.pid + '-' + endpoint.id + '.json')
  const server = net.createServer(socket => {
    socket.on('error', () => socket.destroy())
    read(socket, async request => {
      if (request?.key !== endpoint.key) return socket.destroy()
      try {
        const result = await handle(request)
        socket.end(JSON.stringify({ result }) + '\n')
      } catch (error) {
        socket.end(JSON.stringify({ error: error.message }) + '\n')
      }
    })
  })
  server.listen(pipe(endpoint.id))
  await once(server, 'listening')
  try {
    fs.writeFileSync(file + '.tmp', JSON.stringify(endpoint), { mode: 0o600 })
    fs.renameSync(file + '.tmp', file)
  } catch (error) {
    server.close()
    throw error
  }
  return { dispose() {
    fs.rmSync(file, { force: true })
    if (server.listening) server.close()
  } }
}

function windows() {
  if (!fs.existsSync(directory)) return []
  const active = []
  for (const file of fs.readdirSync(directory)) {
    const match = /^(\d+)-([a-f0-9-]{36})\.json$/.exec(file)
    if (!match) continue
    try {
      process.kill(Number(match[1]), 0)
      const item = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'))
      if (item.id === match[2] && item.key && item.workspace) active.push(item)
    } catch (e) {
      if (!['ENOENT', 'ESRCH'].includes(e.code)) throw e
    }
  }
  return active
}

function call(endpoint, request) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(pipe(endpoint.id))
    socket.once('connect', () => socket.write(JSON.stringify({ ...request, key: endpoint.key }) + '\n'))
    socket.once('error', reject)
    socket.once('close', () => reject(new Error('Ekko disconnected. Check delivery before retrying.')))
    read(socket, response => {
      if (response.error) reject(new Error(response.error))
      else resolve(response.result)
      socket.end()
    })
  })
}

module.exports = { workspaceKey, listen, windows, call }
