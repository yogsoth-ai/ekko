import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const workspace = args[0] === '--workspace'
if (workspace) args.shift()

function install(prefix) {
  execFileSync('npm', ['install', '--global', '--prefix', prefix, '--install-links',
    '--offline', '--ignore-scripts', '--no-fund', '--no-audit', root], { stdio: 'inherit' })
}

function readJSON(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function setupWorkspace(target) {
  let folder = realpathSync(target)
  if (folder.includes(':') || !lstatSync(folder).isDirectory()) throw Error('Expected a directory usable in PATH')
  const main = './cli/lib/node_modules/@yogsoth-ai/ekko/vscode/extension.cjs'
  for (const part of ['.vscode', 'extensions']) {
    folder = join(folder, part)
    const old = lstatSync(folder, { throwIfNoEntry: false })
    if (old && !old.isDirectory()) throw Error('Refusing to install through a link or file: ' + folder)
    if (!old) mkdirSync(folder)
  }
  folder = join(folder, 'ekko-terminals')
  const file = join(folder, 'package.json')
  const old = lstatSync(folder, { throwIfNoEntry: false })
  if (old) {
    const manifest = old.isDirectory() && lstatSync(file, { throwIfNoEntry: false })?.isFile() && readJSON(file)
    if (manifest?.publisher !== 'yogsoth-ai' || manifest.name !== 'ekko-terminals' || manifest.main !== main) {
      throw Error('Another extension already exists at ' + folder)
    }
  } else {
    mkdirSync(folder)
  }
  const prefix = join(folder, 'cli')
  try {
    if (lstatSync(prefix, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('Unexpected link: ' + prefix)
    if (!old) writeFileSync(join(folder, '.gitignore'), '*\n')
    install(prefix)
    const manifest = readJSON(join(prefix, 'lib/node_modules/@yogsoth-ai/ekko/vscode/package.json'))
    writeFileSync(file, JSON.stringify({ ...manifest, main }, null, 2) + '\n')
  } catch (error) {
    if (!old) rmSync(folder, { recursive: true, force: true })
    throw error
  }
  console.log('Prepared Ekko Terminals at ' + folder)
  console.log('Install Ekko Terminals from @recommended:workspace, then open a new integrated terminal.')
}

try {
  if (process.platform === 'win32') {
    const script = join(import.meta.dirname, workspace ? 'install-workspace.ps1' : 'setup.ps1')
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script, ...args], { stdio: 'inherit' })
  } else if (workspace) {
    if (args.length !== 1) throw Error('Usage: npm run setup:workspace -- <folder>')
    setupWorkspace(args[0])
  } else {
    if (args.length > 1) throw Error('Usage: npm run setup -- [prefix]')
    const prefix = args.length ? resolve(args[0]) : join(homedir(), '.local')
    install(prefix)
    console.log('Installed ' + join(prefix, 'bin/ekko'))
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
