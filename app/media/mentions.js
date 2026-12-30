'use strict'

function* mentions(body) {
  let fence = ''
  for (const line of body.split('\n')) {
    const marker = line.trimStart().match(/^`{3,}|^~{3,}/)?.[0]
    if (fence) {
      if (marker?.startsWith(fence)) fence = ''
      continue
    }
    if (marker && !line.trimStart().slice(marker.length).includes(marker)) {
      fence = marker
      continue
    }
    const prose = line
      .replace(/"(?:[A-Za-z]:[\\/]|\\\\)[^"]*"/g, ' ')
      .replace(/(~{3,})[^~]*\1/g, ' ')
      .replace(/(`+)[^`]*\1/g, ' ')
      .replace(/(?<![\w.+-])[\w.+-]+@[\w.-]+\.[\w-]+/g, ' ')
    yield* prose.matchAll(/[@＠][^\s,;:!?()\[\]{}<>，。；：！？（）【】、‘’“”"'`]*/gu)
  }
}

if (typeof module !== 'undefined') module.exports = { mentions }
