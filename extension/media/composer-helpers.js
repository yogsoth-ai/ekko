'use strict'

const INACTIVE_STATES = new Set(['closing', 'close_failed'])

function selectableAgents(agents, op = '@', prefix = '') {
  const needle = String(prefix || '').toLowerCase()
  return (Array.isArray(agents) ? agents : []).filter(agent => {
    if (!agent || INACTIVE_STATES.has(agent.state)) return false
    if (op === '/release' && agent.state !== 'manual') return false
    return !needle || String(agent.name || '').toLowerCase().startsWith(needle)
  })
}

const api = { INACTIVE_STATES, selectableAgents }
if (typeof module !== 'undefined') module.exports = api
if (typeof window !== 'undefined') window.ekkoComposer = api
