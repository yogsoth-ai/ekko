const { randomUUID } = require('node:crypto')
const { existsSync } = require('node:fs')
const { join, resolve } = require('node:path')
const vscode = require('vscode')

function liveChat(channel, scope, workspaceState) {
  const app = vscode.Uri.file(join(__dirname, '../app'))
  const command = 'ekko.openLiveChat'
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left)
  status.text = '$(comment-discussion) Ekko'
  status.tooltip = '打开 Ekko 项目频道'
  status.command = command
  status.show()
  vscode.commands.executeCommand('setContext', 'ekko.active', true)
  let panel, state = { agents: [], messages: [] }
  const username = () => workspaceState.get('username', 'user')
  function refresh() {
    if (panel?.visible) {
      panel.webview.postMessage({ type: 'state', project: vscode.workspace.name, username: username(), ...state })
    }
  }
  const { observe, send } = channel(next => {
    state = next
    refresh()
  }, scope)
  const open = vscode.commands.registerCommand(command, () => {
    if (panel?.visible) return
    if (panel) return panel.reveal(undefined, true)
    panel = vscode.window.createWebviewPanel('ekko.liveChat', 'Ekko · 项目频道',
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: true },
      { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(app, 'media')] })
    panel.onDidDispose(() => { panel = undefined })
    panel.onDidChangeViewState(refresh)
    panel.webview.onDidReceiveMessage(async message => {
      if (message?.type === 'ready') refresh()
      if (message?.type === 'rename') {
        const value = await vscode.window.showInputBox({
          title: '修改当前工作区的用户名', value: username(),
          prompt: '留空恢复为 user，按 Esc 取消',
          validateInput: name => /[\[\]|\p{Cc}\p{Zl}\p{Zp}]/u.test(name) ? '用户名不能包含方括号、竖线或控制字符' : undefined
        })
        if (value === undefined) return
        await workspaceState.update('username', value.trim() || undefined)
        refresh()
        return
      }
      if (message?.type !== 'send') return
      try {
        send(message, username()).catch(err => console.error('Ekko reply:', err))
        panel.webview.postMessage({ type: 'accepted' })
      } catch (err) {
        panel.webview.postMessage({ type: 'rejected', error: err.message })
      }
    })
    panel.webview.html = require('../app/live.js').render(panel.webview, app)
  })
  return {
    observe,
    dispose() {
      panel?.dispose()
      open.dispose()
      status.dispose()
      vscode.commands.executeCommand('setContext', 'ekko.active', false)
    }
  }
}

// A VSIX installed in a profile can be restricted to one local folder at packaging time.
function matchesFolder(target) {
  const { workspaceFile, workspaceFolders } = vscode.workspace
  const uri = workspaceFolders?.[0]?.uri
  return !vscode.env.remoteName && !workspaceFile && workspaceFolders?.length === 1 &&
    uri?.scheme === 'file' && resolve(uri.fsPath).toLowerCase() === resolve(target).toLowerCase()
}

exports.activate = async context => {
  if (process.platform !== 'win32' || !vscode.workspace.isTrusted) return
  const target = context.extension.packageJSON.ekkoWorkspace
  if (target !== undefined && !matchesFolder(target)) return
  const { serve } = await import('./terminals.mjs')
  const { channel } = await import('./channel.mjs')
  // One live workspace can contain multiple folders, even folders shared with other windows.
  const scope = randomUUID()
  const chat = liveChat(channel, scope, context.workspaceState)
  const host = serve(vscode, scope, chat.observe)
  context.subscriptions.push(chat, host)
  const log = vscode.window.createOutputChannel('Ekko Terminals', { log: true })
  context.subscriptions.push(log)
  log.info('EKKO_WORKSPACE_ID=' + scope)
  const env = context.environmentVariableCollection
  env.persistent = false
  env.replace('EKKO_WORKSPACE_ID', scope)
  const cli = join(context.extensionPath, 'cli')
  if (existsSync(join(cli, 'ekko.ps1'))) env.prepend('PATH', cli + ';')
  if (target !== undefined) {
    const watch = vscode.workspace.onDidChangeWorkspaceFolders(() => {
      if (matchesFolder(target)) return
      watch.dispose()
      env.clear()
      chat.dispose()
      host.dispose()
    })
    context.subscriptions.push(watch)
  }
}
