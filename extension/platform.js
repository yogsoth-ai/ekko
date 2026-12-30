'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')

const isWindows = (platform = process.platform) => platform === 'win32'
const pathApi = (platform = process.platform) => (isWindows(platform) ? path.win32 : path.posix)

function splitSearchPath(searchPath = '', platform = process.platform) {
  if (typeof searchPath !== 'string' || !searchPath) return []
  const win = isWindows(platform)
  const p = pathApi(platform)
  const delim = win ? ';' : ':'
  return searchPath
    .split(delim)
    .map(d => d.trim().replace(/^"|"$/g, ''))
    .filter(d => d && p.isAbsolute(d))
}

function isRunnableFile(filePath, { platform = process.platform, fsImpl = fs } = {}) {
  const st = fsImpl.statSync(filePath, { throwIfNoEntry: false })
  if (!st?.isFile()) return false
  if (isWindows(platform)) return true
  if (typeof fsImpl.accessSync !== 'function') return true
  try {
    fsImpl.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function findInPath(name, searchPath, opts = {}) {
  const platform = opts.platform || process.platform
  const p = pathApi(platform)
  for (const dir of splitSearchPath(searchPath, platform)) {
    const candidate = p.join(dir, name)
    if (opts.checkExec ? isRunnableFile(candidate, opts) : opts.fsImpl.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      return candidate
    }
  }
  return undefined
}

function resolveNode(searchPath = process.env.PATH, opts = {}) {
  const platform = opts.platform || process.platform
  const fsImpl = opts.fsImpl || fs
  const name = isWindows(platform) ? 'node.exe' : 'node'
  return findInPath(name, searchPath, { platform, fsImpl, checkExec: true })
}

function resolveCli(cli, entryMap, searchPath = process.env.PATH, opts = {}) {
  const platform = opts.platform || process.platform
  const fsImpl = opts.fsImpl || fs
  const win = isWindows(platform)
  const directName = win ? cli + '.exe' : cli
  const bin = findInPath(directName, searchPath, { platform, fsImpl, checkExec: true })
  if (bin) return { file: bin, prefix: [] }

  const rel = entryMap?.[cli]
  if (rel) {
    const script = findInPath('node_modules/' + rel, searchPath, { platform, fsImpl, checkExec: false })
    if (script) {
      if (win && script.endsWith('.exe')) return { file: script, prefix: [] }
      if (!win && !/\.[cm]?js$/i.test(script) && isRunnableFile(script, { platform, fsImpl })) {
        return { file: script, prefix: [] }
      }
      const node = resolveNode(searchPath, { platform, fsImpl })
      if (node) return { file: node, prefix: [script] }
    }
  }
  return undefined
}

function socketEndpoint(root, opts = {}) {
  const platform = opts.platform || process.platform
  const realpath = opts.realpath || fs.realpathSync.native
  const tmpdir = opts.tmpdir || os.tmpdir
  const dir = realpath(root)
  const key = createHash('sha256').update(isWindows(platform) ? dir.toLowerCase() : dir).digest('hex')
  if (isWindows(platform)) return '\\\\.\\pipe\\ekko-' + key
  const p = path.posix
  const base = opts.baseDir || tmpdir()
  const full = p.join(base, 'ekko-' + key + '.sock')
  // POSIX sockaddr_un.sun_path is limited to 108 bytes (104 on macOS).
  if (Buffer.byteLength(full, 'utf8') <= 100) return full
  const compact = p.join(base, 'ekko-' + key.slice(0, 24) + '.sock')
  if (Buffer.byteLength(compact, 'utf8') <= 100) return compact
  return p.join('/tmp', 'ekko-' + key.slice(0, 24) + '.sock')
}

function clipboardMode(opts = {}) {
  const platform = opts.platform || process.platform
  const remoteName = opts.remoteName ?? process.env.VSCODE_REMOTE_NAME
  if (remoteName || !isWindows(platform)) return 'webview-only'
  return 'windows-powershell'
}

module.exports = {
  isWindows,
  pathApi,
  splitSearchPath,
  isRunnableFile,
  resolveNode,
  resolveCli,
  socketEndpoint,
  clipboardMode
}
