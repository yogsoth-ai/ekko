const vscode = require('vscode')
const { setTimeout: delay } = require('node:timers/promises')
const { catalog } = require('./icons')
const { roster } = require('./roster')
const { window, commands } = vscode
let choices
let edits = Promise.resolve()

function icons() {
  return choices ??= catalog(vscode.env.appRoot, vscode.extensions.all)
}

async function until(check) {
  for (let i = 0; i < 150; i++) {
    if (check()) return
    await delay(10)
  }
  throw Error('VS Code did not confirm the terminal change.')
}

async function pick(index) {
  if (vscode.workspace.getConfiguration('workbench').get('appearanceCustomization.enabled')) {
    throw Error('Automatic icon selection requires the standard terminal picker.')
  }
  // VS Code exposes the picker but has no public terminal icon setter.
  const steps = ['iconSelectBox.focusFirst', ...Array(index).fill('iconSelectBox.focusNext'),
    'iconSelectBox.selectFocused']
  const selection = commands.executeCommand('workbench.action.terminal.changeIcon')
  await Promise.race([
    Promise.all([selection, commands.executeCommand('runCommands', { commands: steps })]),
    delay(5000, null, { ref: false }).then(() => { throw Error('VS Code icon picker timed out.') })
  ])
}

async function change({ pid, title, icon }) {
  if (!Number.isInteger(pid) || !!title === !!icon) throw Error('Invalid terminal edit.')
  if (title && (!roster([{ title }]).length || /[\x00-\x1f\x7f-\x9f]/.test(title))) throw Error('Invalid title.')
  const index = icon ? icons().indexOf(icon) : -1
  if (icon && index < 0) throw Error('Unknown icon: ' + icon + '. Check ekko --icon list.')
  const terminals = window.terminals.filter(t => !t.exitStatus)
  const pids = await Promise.all(terminals.map(t => t.processId))
  const target = terminals[pids.indexOf(pid)]
  if (!target || target.exitStatus) throw Error('Terminal closed.')
  const previous = window.activeTerminal
  try {
    if (previous !== target) {
      target.show(true)
      await until(() => window.activeTerminal === target)
    }
    if (target.exitStatus || window.activeTerminal !== target) throw Error('Active terminal changed.')
    if (icon) await pick(index)
    else {
      await commands.executeCommand('workbench.action.terminal.renameWithArg', { name: title })
      await until(() => target.name === title)
    }
    return title ?? icon
  } finally {
    if (previous && previous !== target && !previous.exitStatus && window.activeTerminal === target) {
      previous.show(!!window.activeTextEditor)
      await until(() => window.activeTerminal === previous || previous.exitStatus)
    }
  }
}

function edit(request) {
  const result = edits.then(() => change(request))
  edits = result.catch(() => {})
  return result
}

module.exports = { edit, icons }
