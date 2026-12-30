'use strict'

;(() => {
  function markers(body) {
    const result = []
    let fence = ''
    let offset = 0
    for (const line of body.split('\n')) {
      const start = offset
      offset += line.length + 1
      const delimiter = line.trimStart().match(/^`{3,}|^~{3,}/)?.[0]
      if (fence) {
        if (delimiter?.startsWith(fence)) fence = ''
        continue
      }
      if (delimiter && !line.trimStart().slice(delimiter.length).includes(delimiter)) {
        fence = delimiter
        continue
      }
      const prose = line.replace(/(`+)[^`]*\1|(~{3,})[^~]*\2/g, code => ' '.repeat(code.length))
      for (const match of prose.matchAll(/(?<!\\)\*\*<([\p{L}\p{N}_.-]+)>\*\*/gu)) {
        const index = start + match.index
        result.push({name: match[1], start: index, end: index + match[0].length})
      }
    }
    return result
  }

  function deletion(body, caret, key) {
    const index = key === 'Backspace' ? caret - 1 : caret
    return markers(body).find(tag => tag.start <= index && index < tag.end)
  }

  const api = { markers, deletion }
  if (typeof module !== 'undefined') module.exports = api
  if (typeof window !== 'undefined') window.ekkoPriority = api
})()
