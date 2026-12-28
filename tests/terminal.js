// A disposable foreground process with a raw inbox and an agent's child-shell layout.
const fs = require('node:fs')
const { execFile } = require('node:child_process')
const base = process.argv[2]

process.stdin.setRawMode(true)
process.stdin.on('data', data => fs.appendFileSync(base + '-inbox', data))
fs.writeFileSync(base + '-inbox', '')
setInterval(() => {
  const file = base + '-request'
  if (!fs.existsSync(file)) return
  const { args, out } = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.unlinkSync(file)
  const win = process.platform === 'win32'
  const quote = s => "'" + s.replaceAll("'", "''") + "'"
  const cmd = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ekko ' + args.map(quote).join(' ')
  execFile(win ? 'powershell.exe' : 'ekko', win ? ['-NoProfile', '-Command', cmd] : args,
    { cwd: __dirname, windowsHide: true }, (error, stdout, stderr) => {
      fs.writeFileSync(out + '.tmp', JSON.stringify({ ok: !error, output: (stdout + stderr).trim() }))
      fs.renameSync(out + '.tmp', out)
    })
}, 50)
