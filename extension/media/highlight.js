'use strict'

;(() => {
const FENCE_OPEN = /^([ \t]{0,3})(`{3,}|~{3,})([^\n]*)$/

const KEYWORDS = {
  js: new Set([
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default', 'delete',
    'do', 'else', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'if',
    'import', 'in', 'instanceof', 'let', 'new', 'null', 'of', 'return', 'static', 'super',
    'switch', 'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while', 'yield',
  ]),
  py: new Set([
    'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class',
    'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global',
    'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return',
    'try', 'while', 'with', 'yield',
  ]),
  go: new Set([
    'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough',
    'false', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'nil', 'package',
    'range', 'return', 'select', 'struct', 'switch', 'true', 'type', 'var',
  ]),
  sh: new Set([
    'case', 'do', 'done', 'elif', 'else', 'esac', 'export', 'fi', 'for', 'function', 'if', 'in',
    'local', 'readonly', 'return', 'then', 'until', 'while',
  ]),
  json: new Set(['true', 'false', 'null']),
}

const LANG_FAMILY = {
  js: 'js', jsx: 'js', ts: 'js', tsx: 'js', mjs: 'js', cjs: 'js', javascript: 'js', typescript: 'js',
  py: 'py', python: 'py',
  go: 'go', golang: 'go',
  sh: 'sh', bash: 'sh', zsh: 'sh', shell: 'sh', ps1: 'sh', powershell: 'sh',
  json: 'json', jsonc: 'json',
  diff: 'diff', patch: 'diff',
}

function normalizeLang(info) {
  const token = (info || '').trim().split(/\s+/)[0] || ''
  return token.toLowerCase().replace(/[^a-z0-9_+#.-]/g, '')
}

function parseFencedBlocks(source) {
  if (typeof source !== 'string' || !source.length) return []
  const lines = source.split('\n')
  const segments = []
  let open = null
  let codeLines = []
  let textLines = []

  const flushText = () => {
    if (!textLines.length) return
    segments.push({ type: 'text', text: textLines.join('') })
    textLines = []
  }
  const flushCode = () => {
    if (!codeLines.length) return
    segments.push({ type: 'code', lang: open.lang, text: codeLines.join('') })
    codeLines = []
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const suffix = i < lines.length - 1 ? '\n' : ''
    if (!open) {
      const match = raw.match(FENCE_OPEN)
      if (match && (match[2][0] !== '`' || !match[3].includes('`'))) {
        flushText()
        open = { char: match[2][0], len: match[2].length, lang: normalizeLang(match[3]) }
        segments.push({ type: 'fence-open', lang: open.lang, text: raw + suffix })
        continue
      }
      textLines.push(raw + suffix)
    } else {
      const close = raw.match(/^([ \t]{0,3})(`{3,}|~{3,})[ \t]*$/)
      if (close && close[2][0] === open.char && close[2].length >= open.len) {
        flushCode()
        segments.push({ type: 'fence-close', lang: open.lang, text: raw + suffix })
        open = null
        continue
      }
      codeLines.push(raw + suffix)
    }
  }
  if (open) flushCode()
  else flushText()
  return segments
}

function tokenizeDiff(code) {
  const lines = code.split('\n')
  const tokens = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] + (i < lines.length - 1 ? '\n' : '')
    if (!line) continue
    if (line.startsWith('@@')) tokens.push({ kind: 'keyword', text: line })
    else if (line.startsWith('+') && !line.startsWith('+++')) tokens.push({ kind: 'string', text: line })
    else if (line.startsWith('-') && !line.startsWith('---')) tokens.push({ kind: 'number', text: line })
    else if (line.startsWith('+++') || line.startsWith('---')) tokens.push({ kind: 'comment', text: line })
    else tokens.push({ kind: 'plain', text: line })
  }
  return tokens
}

function tokenizeCode(code, lang = '') {
  if (!code) return []
  const family = LANG_FAMILY[normalizeLang(lang)] || 'generic'
  if (family === 'diff') return tokenizeDiff(code)

  const keywords = KEYWORDS[family] || KEYWORDS.js
  const hashComment = family === 'py' || family === 'sh'
  const slashComment = family === 'js' || family === 'go' || family === 'json' || family === 'generic'
  const pattern = hashComment
    ? /(#[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)\b/g
    : slashComment
      ? /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Za-z_$][\w$]*)\b/g
      : /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)\b/g

  const tokens = []
  let cursor = 0
  for (const match of code.matchAll(pattern)) {
    const start = match.index
    if (start > cursor) tokens.push({ kind: 'plain', text: code.slice(cursor, start) })
    const text = match[0]
    let kind = 'plain'
    if (match[1]) kind = 'comment'
    else if (match[2]) kind = family === 'json' && /^\s*:/.test(code.slice(start + text.length)) ? 'keyword' : 'string'
    else if (match[3]) kind = 'number'
    else if (match[4] && keywords.has(match[4])) kind = 'keyword'
    tokens.push({ kind, text })
    cursor = start + text.length
  }
  if (cursor < code.length) tokens.push({ kind: 'plain', text: code.slice(cursor) })
  return tokens
}

function renderHighlighted(source, doc, options = {}) {
  const frag = doc.createDocumentFragment()
  const segments = parseFencedBlocks(source)
  const renderText = options.renderText
  for (const seg of segments) {
    if (seg.type === 'text') {
      if (renderText) renderText(frag, seg.text)
      else frag.appendChild(doc.createTextNode(seg.text))
      continue
    }
    if (seg.type === 'fence-open' || seg.type === 'fence-close') {
      const span = doc.createElement('span')
      span.className = 'hl-fence'
      span.textContent = seg.text
      frag.appendChild(span)
      continue
    }
    const block = doc.createElement('span')
    block.className = 'hl-code'
    for (const tok of tokenizeCode(seg.text, seg.lang)) {
      if (tok.kind === 'plain') {
        block.appendChild(doc.createTextNode(tok.text))
      } else {
        const span = doc.createElement('span')
        span.className = 'hl-' + tok.kind
        span.textContent = tok.text
        block.appendChild(span)
      }
    }
    frag.appendChild(block)
  }
  return frag
}

const api = { normalizeLang, parseFencedBlocks, tokenizeCode, renderHighlighted }
if (typeof module !== 'undefined') module.exports = api
if (typeof window !== 'undefined') window.ekkoHighlight = api
})()
