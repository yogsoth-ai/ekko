const { randomUUID } = require('node:crypto')
const { existsSync } = require('node:fs')
const { delimiter, join, resolve } = require('node:path')
const vscode = require('vscode')

// A VSIX installed in a profile can be restricted to one local folder at packaging time.
function matchesFolder(target) {
  const { workspaceFile, workspaceFolders } = vscode.workspace
  const uri = workspaceFolders?.[0]?.uri
  return !vscode.env.remoteName && !workspaceFile && workspaceFolders?.length === 1 &&
    uri?.scheme === 'file' && resolve(uri.fsPath).toLowerCase() === resolve(target).toLowerCase()
}

exports.activate = async context => {
  if (!['win32', 'linux'].includes(process.platform) || !vscode.workspace.isTrusted) return
  const target = context.extension.packageJSON.ekkoWorkspace
  if (target !== undefined && !matchesFolder(target)) return
  const { serve } = await import('./terminals.mjs')
  // One live workspace can contain multiple folders, even folders shared with other windows.
  const scope = randomUUID()
  const host = serve(vscode, scope)
  context.subscriptions.push(host)
  const log = vscode.window.createOutputChannel('Ekko Terminals', { log: true })
  context.subscriptions.push(log)
  log.info('EKKO_WORKSPACE_ID=' + scope)
  const env = context.environmentVariableCollection
  env.persistent = false
  env.replace('EKKO_WORKSPACE_ID', scope)
  const cli = join(context.extensionPath, process.platform === 'win32' ? 'cli' : 'cli/bin')
  const command = process.platform === 'win32' ? 'ekko.ps1' : 'ekko'
  if (existsSync(join(cli, command))) env.prepend('PATH', cli + delimiter)
  if (target !== undefined) {
    const watch = vscode.workspace.onDidChangeWorkspaceFolders(() => {
      if (matchesFolder(target)) return
      watch.dispose()
      env.clear()
      host.dispose()
    })
    context.subscriptions.push(watch)
  }
}
