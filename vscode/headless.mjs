// Directory host for native sessions. On Linux it can also run detached terminals.
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { relative } from 'node:path'
import { pipeFor, workspacePipe } from './pipe.mjs'
import { createHost } from './terminals.mjs'

const scope = process.env.EKKO_WORKSPACE_ID
const root = process.cwd()
const host = createHost(scope, {
  contains(cwd) {
    const path = relative(root, cwd)
    return path !== '..' && !path.startsWith('../')
  },
  open({ cwd, env, shellPath, shellArgs }) {
    if (process.platform !== 'linux') throw Error('Open a VS Code workspace to start managed terminals')
    const socket = pipeFor(scope, env.EKKO_TERMINAL_ID, 'tmux')
    const vars = { ...process.env, ...env, TMUX: null, TMUX_PANE: null }
    for (const key in vars) if (vars[key] === null) delete vars[key]
    // Each control client owns a private tmux server. EOF (including host death) tears it down.
    const client = spawn('tmux', ['-S', socket, '-f', '/dev/null', '-C', 'new-session',
      '-s', 'ekko', '-x', '140', '-y', '40', '-c', cwd, '--', shellPath, ...shellArgs,
      ';', 'set-option', '-s', 'exit-unattached', 'on'
    ], { cwd, env: vars, stdio: ['pipe', 'ignore', 'ignore'] })
    const terminal = { dispose() { client.stdin.end() } }
    client.once('error', err => host.closed(terminal, err))
    client.once('close', () => {
      rmSync(socket, { force: true })
      host.closed(terminal)
    })
    return terminal
  }
})

host.server.once('error', err => {
  // Two simultaneous first launches can race. Both clients use the winner.
  process.send({ error: err.code === 'EADDRINUSE' ? undefined : err.message })
  process.disconnect()
})
host.server.listen(workspacePipe(scope), () => {
  process.send({ ready: true })
  process.disconnect()
  // Open terminals and in-flight requests keep the process alive after startup.
  setTimeout(() => host.server.unref(), 2000)
})
for (const signal of ['SIGTERM', 'SIGINT', 'beforeExit']) process.once(signal, host.dispose)
