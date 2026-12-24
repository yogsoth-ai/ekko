'use strict'

const FENCE_OPEN = /^([ \t]{0,3})(`{3,}|~{3,})([^\n]*)$/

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

function tokenizeCode(code) {
  return code ? [{ kind: 'plain', text: code }] : []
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
