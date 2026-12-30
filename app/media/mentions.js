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

function recipients(body, agents) {
  const ids = new Set()
  // Accept a pasted roster label as well as the compact form inserted by the picker.
  const source = body.replace(/([@＠](?:Codex|Claude|Pi))[ \t]*·[ \t]*/gi, '$1·')
  for (const [token] of mentions(source)) {
    const key = token.slice(1).replace(/\.+$/, '').toLowerCase()
    const matches = agents.filter(({ name, id }) => {
      const [provider, suffix] = name.toLowerCase().split(' · ')
      return [provider, suffix, provider + '·' + suffix, id.toLowerCase()].includes(key)
    })
    if (matches.length !== 1) throw Error('请用 @ 选择具体成员' + (key ? '，无法确定 ' + token : ''))
    if (matches[0].outbound) throw Error(matches[0].name + ' 只能主动发起消息')
    ids.add(matches[0].id)
  }
  if (ids.size) return { to: [...ids], broadcast: false }
  const to = agents.filter(agent => !agent.outbound).map(agent => agent.id)
  if (!to.length) throw Error('暂无可接收消息的成员')
  return { to, broadcast: true }
}

if (typeof module !== 'undefined') module.exports = { mentions, recipients }
