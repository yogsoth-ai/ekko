'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  splitSearchPath,
  resolveNode,
  resolveCli,
  socketEndpoint,
  clipboardMode
} = require('../platform')

function mockFs(files, executableSet = new Set(files)) {
  const set = new Set(files)
  return {
    statSync(p) {
      return set.has(p) ? { isFile: () => true } : undefined
    },
    accessSync(p) {
      if (!executableSet.has(p)) throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
    }
  }
}

const entry = {
  codex: '@openai/codex/bin/codex.js',
  claude: '@anthropic-ai/claude-code/bin/claude.exe',
  gemini: '@google/gemini-cli/bundle/gemini.js'
}

test('resolves POSIX binaries and skips non-executable files for Linux Remote hosts', () => {
  const fsImpl = mockFs(
    ['/usr/local/bin/codex', '/home/wuyu/.local/bin/claude', '/usr/bin/node'],
    new Set(['/home/wuyu/.local/bin/claude', '/usr/bin/node'])
  )
  const search = '/usr/local/bin:/home/wuyu/.local/bin:/usr/bin:./relative'
  assert.deepEqual(splitSearchPath(search, 'linux'), ['/usr/local/bin', '/home/wuyu/.local/bin', '/usr/bin'])
  assert.equal(resolveCli('codex', entry, search, { platform: 'linux', fsImpl }), undefined)
  assert.deepEqual(
    resolveCli('claude', entry, search, { platform: 'linux', fsImpl }),
    { file: '/home/wuyu/.local/bin/claude', prefix: [] }
  )
  assert.equal(resolveNode(search, { platform: 'linux', fsImpl }), '/usr/bin/node')
})

test('resolves npm JS entry via POSIX node when direct CLI binary is absent', () => {
  const script = '/opt/npm/bin/node_modules/@openai/codex/bin/codex.js'
  const fsImpl = mockFs([script, '/usr/bin/node'], new Set(['/usr/bin/node']))
  assert.deepEqual(
    resolveCli('codex', entry, '/opt/npm/bin:/usr/bin', { platform: 'linux', fsImpl }),
    { file: '/usr/bin/node', prefix: [script] }
  )
})

test('preserves Windows exe and node.exe lookup behavior', () => {
  const script = 'C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'
  const fsImpl = mockFs(['C:\\node\\node.exe', script])
  assert.deepEqual(
    resolveCli('codex', entry, '"C:\\npm";C:\\node;.\\local', { platform: 'win32', fsImpl }),
    { file: 'C:\\node\\node.exe', prefix: [script] }
  )
})

test('keeps socket paths within POSIX sun_path limit and disables PowerShell clipboard remotely', () => {
  const winPipe = socketEndpoint('D:\\Ekko', { platform: 'win32', realpath: p => p })
  assert.match(winPipe, /^\\\\\.\\pipe\\ekko-[a-f0-9]{64}$/)

  const shortPosix = socketEndpoint('/home/wuyu/data/ekko', {
    platform: 'linux',
    realpath: p => p,
    baseDir: '/tmp'
  })
  assert.match(shortPosix, /^\/tmp\/ekko-[a-f0-9]{64}\.sock$/)

  const longBase = '/var/folders/xx/very_long_temporary_directory_path_segment_for_socket_limit_test/T'
  const compactPosix = socketEndpoint('/home/wuyu/data/ekko', {
    platform: 'darwin',
    realpath: p => p,
    baseDir: longBase
  })
  assert.ok(Buffer.byteLength(compactPosix, 'utf8') <= 104)

  assert.equal(clipboardMode({ platform: 'win32', remoteName: '' }), 'windows-powershell')
  assert.equal(clipboardMode({ platform: 'win32', remoteName: 'ssh-remote' }), 'webview-only')
  assert.equal(clipboardMode({ platform: 'linux', remoteName: '' }), 'webview-only')
})
