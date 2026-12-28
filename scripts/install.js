const { execSync } = require('node:child_process')
const { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const path = require('node:path')

if (process.env.npm_command !== 'link') process.exit(0)

const root = path.resolve(__dirname, '..')
const run = command => execSync(command, { cwd: root, stdio: 'inherit', windowsHide: true })
const temp = mkdtempSync(path.join(root, '.ekko-'))
const file = path.basename(temp) + '/ekko.vsix'
try {
  run('npm exec --yes --prefer-offline --ignore-scripts --package=@vscode/vsce@4.1.1 -- ' +
    'vsce package --no-dependencies --skip-license --out ' + file)
  run('code --install-extension ' + file + ' --force')
  if (process.platform === 'win32') {
    const prefix = process.env.npm_config_global_prefix
    copyFileSync(path.join(__dirname, 'ekko.ps1'), path.join(prefix, 'ekko.ps1'))
    // MSYS can retire a shim's Windows parent before Node inspects the process tree.
    const shim = path.join(prefix, 'ekko')
    const script = readFileSync(shim, 'utf8')
    writeFileSync(shim, script.replace('basedir=', 'export EKKO_BASH_PID=$(cat /proc/$PPID/winpid 2>/dev/null)\nbasedir='))
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}
