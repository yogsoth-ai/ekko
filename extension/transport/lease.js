'use strict'

// Input is classified at the terminal. Never infer ownership from screen bytes.
function createLease(generation = 0) {
  if (!Number.isSafeInteger(generation) || generation < 0) throw Error('invalid generation')
  let owner = 'ekko', claimed
  function transfer(next) {
    owner = ++generation > Number.MAX_SAFE_INTEGER ? 'revoked' : next
  }
  return {
    get owner() { return owner },
    get generation() { return generation },
    check(expected) {
      if (owner !== 'ekko' || expected !== generation) throw Error('stale lease')
    },
    claim(expected) {
      this.check(expected)
      if (claimed === generation) throw Error('writer already bound')
      claimed = generation
    },
    observe(kind) {
      if (kind === 'input' && owner !== 'revoked') transfer('human')
    },
    handback(expected,{state,writerReleased,approval}) {
      if (owner !== 'human' || expected !== generation || state !== 'idle' ||
          writerReleased !== true || approval !== false) throw Error('unsafe handback')
      transfer('ekko')
    },
    revoke() {
      if (owner !== 'revoked') transfer('revoked')
    }
  }
}

module.exports = {createLease}
