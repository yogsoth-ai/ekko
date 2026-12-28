const agents = require('./agents.json')

function roster(rows) {
  return rows.flatMap(row => {
    const match = /^(\S(?:.*\S)?) \(([^()]+)\)$/.exec(row.title)
    if (!match || !Object.hasOwn(agents, match[2])) return []
    return [{ ...row, name: match[1], type: match[2] }]
  })
}

function recipients(rows, names) {
  const targets = names.map(name => {
    const found = rows.filter(row => row.name.toLowerCase() === name.toLowerCase())
    if (!found.length) throw Error('Agent not found: ' + name)
    if (found.length > 1) throw Error('Ambiguous name: ' + name)
    return found[0]
  })
  return [...new Set(targets)]
}

module.exports = { roster, recipients }
