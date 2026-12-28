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
  const bash = process.env.ProgramFiles + '/Git/bin/bash.exe'
  const useBash = win && process.env.EKKO_ROLE === 'B' && fs.existsSync(bash)
  const quote = s => "'" + s.replaceAll("'", "''") + "'"
  const cmd = 'ekko ' + args.map(quote).join(' ')
  const command = useBash ? [bash, ['-c', 'eval -- "$PI_BASH_COMMAND"']]
    : win ? ['powershell.exe', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + cmd]]
      : ['ekko', args]
  if (useBash) process.env.PI_BASH_COMMAND = cmd
  execFile(...command,
    { cwd: __dirname, windowsHide: true }, (error, stdout, stderr) => {
      fs.writeFileSync(out + '.tmp', JSON.stringify({ ok: !error, output: (stdout + stderr).trim() }))
      fs.renameSync(out + '.tmp', out)
    })
}, 50)
