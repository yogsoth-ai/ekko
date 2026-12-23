'use strict'

const owner = { id: 'human', name: 'Pthahnix', icon: '' }

function* mentions(body) {
  let fence = ''
  for (const line of body.split('\n')) {
    const marker = line.trimStart().match(/^`{3,}|^~{3,}/)?.[0]
    if (fence) {
      if (marker?.startsWith(fence)) fence = ''
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    const prose = line.replace(/`[^`]*`/g, ' ').replace(/[\w.+-]+@[\w.-]+\.[\w-]+/g, ' ')
    yield* prose.matchAll(/[@＠][^\s,;:!?()\[\]{}<>，。；：！？（）【】、‘’“”"'`]*/gu)
  }
}

function recipients(body, senderId, agents) {
  const byName = new Map([...agents, owner].map(agent => [agent.name, agent]))
  const targets = new Map()
  for (const [token] of mentions(body)) {
    const name = token.slice(1).replace(/\.+$/, '')
    const target = byName.get(name)
    if (!target || token[0] !== '@') throw new Error('unknown recipient ' + token)
    if (target.id === senderId) throw new Error('cannot address yourself')
    targets.set(target.id, target)
  }
  return targets.size ? [...targets.values()] : agents.filter(agent => agent.id !== senderId)
}

module.exports = { recipients }
