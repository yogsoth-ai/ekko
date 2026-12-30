'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { version } = require('../package.json')

test('the three release archives work without the checkout or a global Ekko installation', { timeout: 100000 }, t => {
  const folder = path.resolve(__dirname, '../../dist/v' + version)
  const sums = fs.readFileSync(path.join(folder, 'SHA256SUMS'), 'utf8').trim().split(/\r?\n/)
  const names = ['ekko-win32-x64.vsix', 'ekko-init.zip', 'ekko-chat.zip']
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ekko local & '))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }))
  assert.equal(sums.length, names.length)
  for (const name of names) {
    const file = path.join(folder, name)
    const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    assert.ok(sums.includes(hash + '  ' + name))
    execFileSync(path.join(process.env.SystemRoot,'System32','tar.exe'), ['-xf', file, '-C', tmp], { windowsHide: true })
  }
  const license = fs.readFileSync(path.resolve(__dirname, '../../LICENSE'))
  for (const file of ['ekko-init/LICENSE', 'ekko-chat/LICENSE', 'extension/LICENSE.txt']) {
    assert.deepEqual(fs.readFileSync(path.join(tmp, file)), license)
  }
  const root = path.join(tmp, 'demo')
  fs.mkdirSync(root)
  const env = { ...process.env, EKKO_USER_DATA_DIR: path.join(tmp, 'profile'), EKKO_EXTENSIONS_DIR: path.join(tmp, 'extensions') }
  const install = () => execFileSync(process.execPath, [path.join(tmp, 'ekko-init/scripts/init.cjs'), '--root', root, '--from', folder],
    { cwd: tmp, env, windowsHide: true, encoding: 'utf8', timeout: 45000 })
  assert.match(install(), /Channel ready/)
  const db = path.join(root, 'channel/ekko.db')
  const first = fs.statSync(db)
  assert.match(install(), /Channel ready/)
  assert.equal(fs.statSync(db).ino, first.ino)
  const installed = fs.readdirSync(env.EKKO_EXTENSIONS_DIR).find(d => d.startsWith('yogsoth-ai.ekko-' + version))
  assert.ok(installed)
  const ext = path.join(env.EKKO_EXTENSIONS_DIR, installed)
  const runtime = require('node:module').createRequire(path.join(ext, 'extension.js'))
  assert.ok(runtime('./launch').icons.length > 200)
  assert.ok(runtime('./session').Session)
  assert.ok(runtime('@lydell/node-pty').spawn)
  // Windows holds a loaded native module open until the importing process exits.
  execFileSync(process.execPath, ['-e', "require('node:assert').ok(require('@lydell/node-pty-win32-x64/conpty.node').startProcess)"],
    { cwd: ext, windowsHide: true })
  for (const asset of ['skills/ekko-chat/scripts/ekko.cjs', 'skills/ekko-chat/SKILL.md', 'media/chat.js', 'media/native.js',
    'node_modules/@xterm/xterm/lib/xterm.js', 'node_modules/@xterm/addon-fit/lib/addon-fit.js', 'node_modules/@vscode/codicons/dist/codicon.ttf']) {
    assert.ok(fs.existsSync(path.join(ext, asset)), asset)
  }
  assert.deepEqual(fs.readFileSync(path.join(tmp, 'ekko-chat/scripts/ekko.cjs')), fs.readFileSync(path.join(ext, 'skills/ekko-chat/scripts/ekko.cjs')))
  assert.ok(!fs.existsSync(path.join(ext, 'test')))
  for (const file of ['driver.js','routing.js','media/chat.js','media/accent.css','daemon-entry.js']) {
    assert.deepEqual(fs.readFileSync(path.join(ext,file)), fs.readFileSync(path.join(__dirname,'..',file)))
  }
  const attach = 'ekko-chat/scripts/ekko-attach.cjs'
  assert.deepEqual(fs.readFileSync(path.join(tmp,attach)),fs.readFileSync(path.join(ext,'skills',attach)))
})
