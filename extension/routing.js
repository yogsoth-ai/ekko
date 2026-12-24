'use strict'

const { mentions } = require('./media/mentions')
const { normalizeInput } = require('./history')

const owner = { id: 'human', name: 'Pthahnix', icon: '' }
const passiveKinds = new Set(['note', 'notice', 'progress'])
const questionKinds = new Set(['question', 'lookup'])
const unavailableStates = new Set(['starting', 'closing', 'blocked', 'manual', 'input_guard'])

function explicitTargets(body, senderId, members) {
  const byName = new Map([...members, owner].map(agent => [agent.name, agent]))
  const targets = new Map()
  for (const [token] of mentions(body)) {
    const name = token.slice(1).replace(/\.+$/, '')
    const target = byName.get(name)
    if (!target || token[0] !== '@') throw new Error('unknown recipient ' + token)
    if (target.id === senderId) throw new Error('cannot address yourself')
    targets.set(target.id, target)
  }
  return [...targets.values()]
}

function pickAvailable(candidates) {
  const ready = candidates.filter(a => !unavailableStates.has(a.state))
  return ready.find(a => a.state === 'idle') || ready[0] || null
}

function routePost(post, members = [], claims = [], options = {}) {
  const sender = post.sender || owner
  const body = post.body || ''
  const kind = post.kind || 'chat'
  const topic = (post.topic || '').trim()
  const activeMembers = members.filter(a => a.state !== 'closing' && a.state !== 'close_failed')
  const eligible = activeMembers.filter(a => a.id !== sender.id)

  // Explicit @ mentions always validate first, even when zero agents are online.
  const mentioned = explicitTargets(body, sender.id, activeMembers)
  if (mentioned.length) {
    const wakeTier = post.urgent ? 'urgent' : (post.soft ? 'soft' : (sender.id === owner.id ? 'urgent' : 'soft'))
    return {
      targets: mentioned,
      reason: 'explicit_mention',
      wakeTier,
      visibility: post.visibility || 'targeted',
      reference: null,
    }
  }

  // Explicit all-hands exception wakes all eligible teammates.
  if (post.all || kind === 'all') {
    if (!eligible.length) {
      if (sender.id === owner.id) {
        return { targets: [], reason: 'no_online_members', wakeTier: 'passive', visibility: post.visibility || 'public', reference: null }
      }
      throw new Error('当前没有其他在线成员')
    }
    return {
      targets: eligible,
      reason: 'explicit_all',
      wakeTier: post.urgent || (sender.id === owner.id && !post.soft) ? 'urgent' : 'soft',
      visibility: post.visibility || 'public',
      reference: null,
    }
  }

  // Record / notice / progress posts persist with zero wakeups.
  if (passiveKinds.has(kind)) {
    return {
      targets: [],
      reason: 'record_only',
      wakeTier: 'passive',
      visibility: post.visibility || 'public',
      reference: null,
    }
  }

  // Exact same-scope/topic/version duplicate reuses existing record with zero wakeups.
  if (post.reusable) {
    return {
      targets: [],
      reason: 'reused',
      wakeTier: 'passive',
      visibility: post.visibility || 'public',
      reference: post.reusable.id,
    }
  }

  // Public questions or scoped topic posts wake at most one responsible owner.
  if (questionKinds.has(kind) || (post.visibility === 'public' && topic)) {
    if (!eligible.length && sender.id === owner.id) {
      return {targets:[], reason:'no_online_members', wakeTier:'passive', visibility:'public', reference:null}
    }
    const wakeTier = post.urgent ? 'urgent' : 'soft'
    const matchingClaims = topic
      ? claims.filter(c => c.topic === topic || c.taskKey === topic)
      : []

    const activeOwnerClaim = matchingClaims.find(c => c.state === 'active')
    if (activeOwnerClaim) {
      const ownerAgent = eligible.find(a => a.id === activeOwnerClaim.ownerId && !unavailableStates.has(a.state))
      if (ownerAgent) {
        return { targets: [ownerAgent], reason: 'topic_owner', wakeTier, visibility: post.visibility || 'public', reference: null }
      }
    }

    const suspectClaim = matchingClaims.find(c => c.state === 'suspect')
    if (suspectClaim) {
      const coordinator = options.coordinatorId && eligible.find(a => a.id === options.coordinatorId && !unavailableStates.has(a.state))
      const inspector = pickAvailable(eligible) || coordinator
      if (inspector) {
        return { targets: [inspector], reason: 'inspect_suspect', wakeTier, visibility: post.visibility || 'public', reference: null }
      }
    }

    if (topic) {
      const roleMatch = pickAvailable(eligible.filter(a => Array.isArray(a.topics) && a.topics.includes(topic)))
      if (roleMatch) {
        return { targets: [roleMatch], reason: 'role_owner', wakeTier, visibility: post.visibility || 'public', reference: null }
      }
    }

    if (options.coordinatorId) {
      const coord = eligible.find(a => a.id === options.coordinatorId && !unavailableStates.has(a.state))
      if (coord) {
        return { targets: [coord], reason: 'coordinator_fallback', wakeTier, visibility: post.visibility || 'public', reference: null }
      }
    }

    const single = pickAvailable(eligible)
    if (single) {
      return { targets: [single], reason: 'single_available', wakeTier, visibility: post.visibility || 'public', reference: null }
    }
    return { targets: [], reason: 'no_available_owner', wakeTier: 'passive', visibility: post.visibility || 'public', reference: null }
  }

  // Human zero-member self-notes persist cleanly (#65).
  if (!eligible.length) {
    if (sender.id === owner.id) {
      return { targets: [], reason: 'no_online_members', wakeTier: 'passive', visibility: post.visibility || 'public', reference: null }
    }
    throw new Error('当前没有其他在线成员')
  }

  // Default legacy plain broadcast preserves backwards compatibility.
  return {
    targets: eligible,
    reason: 'broadcast',
    wakeTier: post.urgent || sender.id === owner.id ? 'urgent' : 'soft',
    visibility: post.visibility || 'targeted',
    reference: null,
  }
}

class SoftQueue {
  constructor() {
    this.pending = new Map()
  }

  size(agentId) {
    return this.pending.get(agentId)?.length || 0
  }

  deliver(agentId, driver, source, body, notify, wakeTier = 'soft') {
    if (wakeTier === 'passive') return
    if (wakeTier === 'urgent') return driver.deliver(source, body, notify)

    const state = driver.state
    if (state === 'manual') return notify('failed', '手动接管')
    if (state === 'input_guard') return notify('failed', '输入保护')
    if (state === 'closing') return notify('failed', '会话已退出')
    if (state === 'blocked' || state === 'starting') return notify('failed', '会话尚未就绪')

    const queue = this.pending.get(agentId)
    if (state === 'idle' && (!queue || queue.length === 0)) {
      return driver.deliver(source, body, notify)
    }
    const list = queue || []
    list.push({ source, body, notify })
    this.pending.set(agentId, list)
    notify('queued', '等待当前回合结束')
  }

  sync(agentId, driver) {
    const list = this.pending.get(agentId)
    if (!list || !list.length) return
    const state = driver.state
    if (state === 'manual') return this.failAll(agentId, '手动接管')
    if (state === 'input_guard') return this.failAll(agentId, '输入保护')
    if (state === 'closing') return this.failAll(agentId, '会话已退出')
    if (state !== 'idle') return
    const next = list.shift()
    if (!list.length) this.pending.delete(agentId)
    try { driver.deliver(next.source, next.body, next.notify) }
    catch (error) { next.notify('failed', error.message) }
  }

  failAll(agentId, reason) {
    const list = this.pending.get(agentId)
    if (!list) return
    this.pending.delete(agentId)
    for (const item of list) {
      try { item.notify('failed', reason) }
      catch {}
    }
  }

  clear() {
    for (const agentId of [...this.pending.keys()]) this.failAll(agentId, '项目已关闭')
  }
}

module.exports = { routePost, normalizeInput, SoftQueue }
