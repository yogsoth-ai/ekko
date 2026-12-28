const fs = require('node:fs')
const path = require('node:path')

// Match the desktop terminal picker: first occurrence of each glyph, excluding compact variants.
function catalog(root, extensions) {
  const file = path.join(root, 'out/vs/workbench/workbench.desktop.main.js')
  const source = fs.readFileSync(file, 'utf8')
  const first = /\b([\w$]+)\("add",(?:6e4|60000)\),plus:/.exec(source)
  if (!first) throw Error('Cannot read the icon catalog for this VS Code build.')
  const glyphs = new Map()
  for (const [, fn, id, code] of source.slice(first.index, first.index + 100000)
    .matchAll(/([\w$]+)\("([\w-]+)",(\d+|6e4|"[\w-]+")\)/g)) {
    if (fn !== first[1]) continue
    const glyph = code.startsWith('"') ? glyphs.get(code.slice(1, -1)) : Number(code)
    if (glyph === undefined) throw Error('Unrecognized icon alias: ' + id)
    glyphs.set(id, glyph)
  }
  if (!glyphs.has('terminal') || !glyphs.has('history')) throw Error('Incomplete VS Code icon catalog.')
  const used = new Set()
  for (const [id, glyph] of glyphs) {
    if (id !== 'layout-density-compact' && /(^|-)(small|compact)($|-)/.test(id)) used.add(glyph)
  }
  const result = []
  for (const [id, glyph] of glyphs) {
    if (id !== 'blank' && !used.has(glyph)) {
      result.push(id)
      used.add(glyph)
    }
  }
  return [...new Set([...result, ...contributed(extensions)])]
}

function contributed(extensions) {
  const glyphs = new Map()
  for (const ext of extensions) {
    for (const [id, icon] of Object.entries(ext.packageJSON.contributes?.icons ?? {})) {
      const { fontPath, fontCharacter } = icon.default ?? {}
      if (!fontPath || !fontCharacter) continue
      const key = [ext.id, fontPath, fontCharacter].join(':')
      if (!glyphs.has(key)) glyphs.set(key, id)
    }
  }
  return [...glyphs.values()]
}

module.exports = { catalog, contributed }
