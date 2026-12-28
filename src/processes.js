const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const fs = require('node:fs')
const path = require('node:path')
const agents = require('./agents.json')

const win = process.platform === 'win32'
const command = win ? path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') : 'ps'
const args = win ? ['-NoProfile', '-NonInteractive', '-Command',
  'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine | ForEach-Object {' +
  ' $cmd = if ($_.Name -eq "node.exe") { $_.CommandLine -replace "[\\r\\n].*" };' +
  ' "$($_.ProcessId) $($_.ParentProcessId) $($_.Name) $cmd" }']
  : ['-A', '-ww', '-o', 'pid=,ppid=,args=']

function parse(output) {
  const tree = new Map()
  for (const line of output.split(/\r?\n/)) {
    const row = /^\s*(\d+)\s+(\d+)\s+("[^"]+"|\S+)\s*(.*)$/.exec(line)
    if (!row) continue
    const [, pid, parent, executable, args] = row
    const program = executable.split(/[\\/]/).pop().replace(/^-|\.exe"?$|"$/gi, '').toLowerCase()
    let entry = program
    if (/^node(js)?$/.test(program)) {
      const file = args.replace(/^("[^"]*node\.exe"|[^\s]*node\.exe)\s+/i, '').match(/^"([^"]+)"|^(\S+)/)
      entry = (file?.[1] ?? file?.[2] ?? '').replaceAll('\\', '/')
    }
    const type = Object.keys(agents).find(key => agents[key].some(s => entry === s || entry.endsWith('/' + s)))
    tree.set(+pid, { parent: +parent, type, shell: /^(?:powershell|pwsh|cmd|(?:ba|z|da|fi|k)?sh|env)$/.test(program) })
  }
  return tree
}

// VS Code ships this native snapshotter. Starting CIM for each concurrent CLI can take seconds.
function desktopProcesses() {
  const { LOCALAPPDATA, ProgramFiles } = process.env
  for (const root of [LOCALAPPDATA && path.join(LOCALAPPDATA, 'Programs'), ProgramFiles]) {
    if (!root || !path.isAbsolute(root)) continue
    const dir = path.join(root, 'Microsoft VS Code')
    try {
      const versions = fs.readdirSync(dir).filter(s => /^[a-f0-9]{10}$/.test(s))
      for (const version of [...versions, '']) {
        const binary = path.join(dir, version, 'resources/app/node_modules.asar.unpacked',
          '@vscode/windows-process-tree/build/Release/windows_process_tree.node')
        if (!fs.existsSync(binary)) continue
        const api = require(binary)
        if (typeof api.getProcessList === 'function') return api
      }
    } catch { /* Missing installation or incompatible native build. CIM still works. */ }
  }
}

function windowsTree(rows) {
  return parse(rows.map(({ pid, ppid, name, commandLine }) => {
    const cmd = name === 'node.exe' ? commandLine?.split(/[\r\n]/, 1)[0] : ''
    return [pid, ppid, name, cmd].join(' ')
  }).join('\n'))
}

const native = win && desktopProcesses()
async function processes() {
  if (native) {
    const list = await new Promise(resolve => native.getProcessList(resolve, 2)).catch(() => null)
    if (list?.length) return windowsTree(list)
  }
  const { stdout } = await promisify(execFile)(command, args, { windowsHide: true, timeout: 12000, maxBuffer: 8 * 1024 * 1024 })
  return parse(stdout)
}

function ancestors(tree, start) {
  const chain = new Set()
  for (let pid = start; pid > 1 && !chain.has(pid); pid = tree.get(pid)?.parent) chain.add(pid)
  return [...chain]
}

function caller(tree, rows, start = process.ppid) {
  const chain = ancestors(tree, start)
  const matches = rows.filter(row => chain.includes(row.pid))
  if (matches.length === 1) return matches[0]
  throw Error('Cannot identify the calling terminal. Use a VS Code terminal and start Codex with --no-daemon.')
}

function agent(tree, root) {
  const hits = []
  const shells = new Set([root])
  for (const pid of shells) {
    const proc = tree.get(pid)
    if (proc?.type) hits.push({ pid, type: proc.type })
    else if (proc?.shell) {
      for (const [id, child] of tree) if (child.parent === pid) shells.add(id)
    }
  }
  if (hits.length === 1) return hits[0]
}

module.exports = { parse, windowsTree, processes, ancestors, caller, agent }
