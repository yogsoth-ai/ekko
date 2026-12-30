const { randomUUID } = require('node:crypto')
const { existsSync } = require('node:fs')
const { join } = require('node:path')
const vscode = require('vscode')

exports.activate = async context => {
  if (process.platform !== 'win32' || !vscode.workspace.isTrusted) return
  const { serve } = await import('./terminals.mjs')
  // One live workspace can contain multiple folders, even folders shared with other windows.
  const scope = randomUUID()
  context.subscriptions.push(serve(vscode, scope))
  const env = context.environmentVariableCollection
  env.persistent = false
  env.replace('EKKO_WORKSPACE_ID', scope)
  const cli = join(context.extensionPath, 'cli')
  if (existsSync(join(cli, 'ekko.ps1'))) env.prepend('PATH', cli + ';')
}
