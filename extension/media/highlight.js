'use strict'

;(() => {
const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})([^\r\n]*)$/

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

function linesOf(source) {
  return source.match(/[^\r\n]*(?:\r\n?|\n)|[^\r\n]+$/g) || []
}

function parseFencedBlocks(source) {
  if (typeof source !== 'string' || !source.length) return []
  const lines = linesOf(source)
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

  for (const line of lines) {
    const raw = line.replace(/[\r\n]+$/, '')
    const prefix = raw.match(/^(?: {0,3}>[ \t]?)+/)?.[0] || ''
    const depth = prefix.split('>').length - 1
    if (open && depth < open.depth) {
      flushCode()
      open = null
    }
    if (!open) {
      const match = raw.slice(prefix.length).match(FENCE_OPEN)
      if (match && (match[2][0] !== '`' || !match[3].includes('`'))) {
        flushText()
        open = { depth, char: match[2][0], len: match[2].length, lang: normalizeLang(match[3]) }
        segments.push({ type: 'fence-open', lang: open.lang, text: line })
        continue
      }
      textLines.push(line)
    } else {
      const close = (depth === open.depth ? raw.slice(prefix.length) : raw).match(/^( {0,3})(`{3,}|~{3,})[ \t]*$/)
      if (close && close[2][0] === open.char && close[2].length >= open.len) {
        flushCode()
        segments.push({ type: 'fence-close', lang: open.lang, text: line })
        open = null
        continue
      }
      codeLines.push(line)
    }
  }
  if (open) flushCode()
  else flushText()
  return segments
}

function tokenizeDiff(code) {
  const tokens = []
  for (const line of linesOf(code)) {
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
  const name = normalizeLang(lang)
  const family = Object.hasOwn(LANG_FAMILY, name) ? LANG_FAMILY[name] : 'generic'
  if (family === 'diff') return tokenizeDiff(code)

  const keywords = KEYWORDS[family] || KEYWORDS.js
  const hashComment = family === 'py' || family === 'sh'
  // Consume unfinished comments and strings to the current line or block
  // boundary. An incomplete draft must not re-tokenize their contents.
  const pattern = hashComment
    ? /(#[^\r\n]*)|("(?:\\[^\r\n]|[^"\\\r\n])*"?|'(?:\\[^\r\n]|[^'\\\r\n])*'?)|\b(0[xX][\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b|\b([A-Za-z_]\w*)\b/g
    : /(\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\[^\r\n]|[^"\\\r\n])*"?|'(?:\\[^\r\n]|[^'\\\r\n])*'?|`(?:\\[\s\S]|[^`\\])*`?)|\b(0[xX][\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b|\b([A-Za-z_$][\w$]*)\b/g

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

function span(parent, doc, kind, text) {
  const node = doc.createElement('span')
  node.className = 'hl-' + kind
  if (text !== undefined) node.textContent = text
  parent.appendChild(node)
  return node
}

// Pair matching runs before creating nodes. Unmatched delimiters in a
// partially typed draft remain ordinary text. Backticks take precedence.
function appendInline(parent, doc, text, prose, table = false) {
  const ticks = new Map()
  const pairs = new Map()
  for (const match of text.matchAll(/`+/g)) {
    const prev = ticks.get(match[0])
    if (prev !== undefined) pairs.set(prev, match.index + match[0].length)
    ticks.set(match[0], match.index)
  }
  const marks = []
  const stack = []
  const pattern = /\\[\\`*_~!\[\]<>|]|`+|!?\[(?:\\.|[^\]\\[])*\](?:\((?:\\.|[^()\\]|\([^()]*\))*\)|\[[^\]]*\])|<(?:https?:\/\/|mailto:)[^<>\s]+>|<[\w.+-]+@[\w.-]+>|https?:\/\/[^\s<>]+|[*]+|_+|~+|\|/gi
  for (let match; (match = pattern.exec(text));) {
    const start = match.index
    const marker = match[0]
    if (marker[0] === '\\') continue
    if (marker[0] === '`') {
      const end = pairs.get(start)
      if (end !== undefined) {
        marks.push({ start, end, kind: 'raw' })
        pattern.lastIndex = end
      }
      continue
    }
    const end = pattern.lastIndex
    if (marker === '|') {
      if (table) marks.push({ start, end, kind: 'table' })
      continue
    }
    if (!/^[*_~]/.test(marker)) {
      marks.push({ start, end, kind: 'link' })
      continue
    }
    if (marker.length > 3 || (marker[0] === '~' && marker !== '~~')) continue
    const before = text[start - 1] || ' '
    const after = text[end] || ' '
    if (marker[0] === '_' && /\w/.test(before) && /\w/.test(after)) continue
    let remaining = marker.length
    if (!/\s/.test(before)) {
      while (remaining && stack.length) {
        const open = stack.at(-1)
        if (open.char !== marker[0] || open.size > remaining) break
        remaining -= open.size
        stack.pop()
        open.matched = true
        marks.push({ start: end - remaining - open.size, end: end - remaining, close: true })
      }
    }
    if (/\s/.test(after) || stack.length >= 64) continue
    while (remaining) {
      const size = Math.min(2, remaining)
      const kind = marker[0] === '~' ? 'strike' : size === 2 ? 'bold' : 'italic'
      const open = { start: end - remaining, end: end - remaining + size, char: marker[0], size, kind }
      marks.push(open)
      stack.push(open)
      remaining -= size
    }
  }

  const parents = [parent]
  let cursor = 0
  for (const mark of marks) {
    if (mark.size && !mark.matched) continue
    const target = parents.at(-1)
    if (cursor < mark.start) prose(target, text.slice(cursor, mark.start))
    const literal = text.slice(mark.start, mark.end)
    if (mark.close) {
      target.appendChild(doc.createTextNode(literal))
      parents.pop()
    } else {
      const node = span(target, doc, mark.kind)
      node.appendChild(doc.createTextNode(literal))
      if (mark.size) parents.push(node)
    }
    cursor = mark.end
  }
  if (cursor < text.length) prose(parent, text.slice(cursor))
}

function appendMarkdown(fragment, doc, text, prose) {
  const lines = linesOf(text)
  let inTable = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let body = line.replace(/[\r\n]+$/, '')
    const ending = line.slice(body.length)
    let target = fragment
    const quote = body.match(/^(?: {0,3}>[ \t]?)+/)
    if (quote) {
      target = span(fragment, doc, 'quote')
      target.appendChild(doc.createTextNode(quote[0]))
      body = body.slice(quote[0].length)
    }
    const next = lines[i + 1]?.trimEnd()
    const separator = next?.includes('|') && /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/.test(next.trim())
    inTable = body.includes('|') && (inTable || separator)
    if (body.trim() && next && /^ {0,3}(?:=+|-+)$/.test(next) && !quote && !/^ {0,3}(?:[-+*]|\d+[.)])\s/.test(body)) {
      const heading = span(target, doc, 'heading')
      appendInline(heading, doc, body, prose)
      heading.appendChild(doc.createTextNode(ending + lines[++i]))
      continue
    }
    if (inTable) {
      appendInline(target, doc, body, prose, true)
    } else if (/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(body)) {
      span(target, doc, 'rule', body)
    } else if (/^ {0,3}\[[^\]]+\]:[ \t]*\S/.test(body)) {
      span(target, doc, 'link', body)
    } else if (/^(?: {4}|\t)/.test(body)) {
      span(target, doc, 'raw', body)
    } else {
      const list = body.match(/^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\](?:[ \t]+|$))?/)
      if (list) {
        span(target, doc, 'list', list[0])
        body = body.slice(list[0].length)
      }
      if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(body)) target = span(target, doc, 'heading')
      appendInline(target, doc, body, prose)
    }
    if (ending) fragment.appendChild(doc.createTextNode(ending))
  }
}

function renderHighlighted(source, doc, options = {}) {
  const frag = doc.createDocumentFragment()
  const segments = parseFencedBlocks(source)
  const prose = options.renderText || ((parent, text) => parent.appendChild(doc.createTextNode(text)))
  for (const seg of segments) {
    if (seg.type === 'text') {
      appendMarkdown(frag, doc, seg.text, prose)
      continue
    }
    if (seg.type === 'fence-open' || seg.type === 'fence-close') {
      span(frag, doc, 'fence', seg.text)
      continue
    }
    const block = span(frag, doc, 'code')
    for (const tok of tokenizeCode(seg.text, seg.lang)) {
      if (tok.kind === 'plain') {
        block.appendChild(doc.createTextNode(tok.text))
      } else {
        span(block, doc, tok.kind, tok.text)
      }
    }
  }
  return frag
}

const api = { normalizeLang, parseFencedBlocks, tokenizeCode, renderHighlighted }
if (typeof module !== 'undefined') module.exports = api
if (typeof window !== 'undefined') window.ekkoHighlight = api
})()
