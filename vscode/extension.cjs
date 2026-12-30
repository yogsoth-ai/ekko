const vscode = require('vscode')

exports.activate = async context => {
  const { serve } = await import('./terminals.mjs')
  if (process.platform !== 'win32' || !vscode.workspace.isTrusted) return
  const folders = new Map()
  function update({ added, removed }) {
    for (const folder of removed) {
      folders.get(folder.uri.fsPath)?.dispose()
      folders.delete(folder.uri.fsPath)
    }
    for (const { uri } of added) {
      if (uri.scheme === 'file') folders.set(uri.fsPath, serve(vscode, uri.fsPath))
    }
  }
  update({ added: vscode.workspace.workspaceFolders || [], removed: [] })
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(update), {
    dispose: () => { for (const folder of folders.values()) folder.dispose() }
  })
}
