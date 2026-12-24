'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')

// The webview has one foreground per class. Prefer the standard TextMate
// scope, then alternate names used by Markdown grammars and theme authors.
const scopes = {
  heading: ['markup.heading', 'entity.name.section', 'punctuation.definition.heading'],
  bold: ['markup.bold', 'markup.strong'],
  italic: ['markup.italic', 'markup.emphasis'],
  raw: ['markup.inline.raw', 'markup.raw.inline', 'markup.raw'],
  quote: ['markup.quote', 'punctuation.definition.quote'],
  list: ['markup.list', 'punctuation.definition.list'],
  link: ['markup.link', 'markup.underline.link', 'string.other.link', 'meta.link'],
  keyword: ['keyword', 'storage.type'],
  string: ['string'],
  comment: ['comment'],
  number: ['constant.numeric', 'number'],
}

function parseTheme(text) {
  // Shield entire quoted strings in both passes, including URLs and ",]".
  const json = text.replace(/^\uFEFF/, '').replace(
    /"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    token => token.startsWith('/') ? ' ' : token
  )
  return JSON.parse(json.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[\]}])/g, token => token === ',' ? '' : token))
}

async function loadRules(extensionPath, entry) {
  const root = await fs.realpath(extensionPath)
  const seen = new Set()
  const layers = []
  let file = path.resolve(root, entry)
  while (seen.size < 32) {
    try {
      const real = await fs.realpath(file)
      const relative = path.relative(root, real)
      if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative) || seen.has(real)) break
      seen.add(real)
      const theme = parseTheme(await fs.readFile(real, 'utf8'))
      if (Array.isArray(theme.tokenColors)) layers.push(theme.tokenColors)
      if (typeof theme.include !== 'string' || !theme.include) break
      file = path.resolve(path.dirname(real), theme.include)
    } catch {
      // A missing or invalid base should not discard the child theme.
      break
    }
  }
  return layers.reverse().flat()
}

function tokenVariables(rules) {
  const colors = new Map()
  for (const rule of rules) {
    const color = rule?.settings?.foreground
    if (typeof color !== 'string' || !/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)) continue
    for (const group of [rule.scope].flat()) {
      if (typeof group !== 'string') continue
      for (const selector of group.split(',')) {
        const parts = selector.trim().split(/\s+/)
        // Only Markdown parents are meaningful outside fenced source.
        if (parts.length > 1 && !parts.slice(0, -1).every(p => /^(?:text\.html\.markdown|source\.gfm|markup\.)/.test(p))) continue
        const scope = parts.at(-1)
        if (scope) colors.set(scope, color)
      }
    }
  }
  const vars = {}
  for (const [kind, names] of Object.entries(scopes)) {
    for (const name of names) {
      const exact = kind === 'keyword' || kind === 'string' || kind === 'comment' || kind === 'number'
        ? colors.get(name) : colors.get(name + '.markdown') || colors.get(name)
      const color = exact || [...colors].find(([scope]) => scope.startsWith(name + '.'))?.[1]
      if (!color) continue
      vars['--ekko-hl-' + kind] = color
      break
    }
  }
  return vars
}

async function readThemeTokens(vscode) {
  const active = vscode.workspace.getConfiguration('workbench').get('colorTheme')
  if (!active) return {}
  let match
  for (const extension of vscode.extensions.all) {
    const themes = extension.packageJSON?.contributes?.themes
    if (!Array.isArray(themes)) continue
    for (const theme of themes) {
      if (!theme?.path || (theme.id !== active && theme.label !== active)) continue
      if (!match || theme.id === active) match = { extension, theme }
    }
  }
  if (!match) return {}
  try {
    const { extension, theme } = match
    return tokenVariables(await loadRules(extension.extensionPath, theme.path))
  } catch {
    return {}
  }
}

module.exports = { readThemeTokens }
