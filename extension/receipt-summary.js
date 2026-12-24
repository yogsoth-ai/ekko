'use strict'

// Summarize only messages already visible to the caller. Never infer completion.
function summarize(messages) {
  const counts = { messages: messages.length, targets: 0, started: 0, delivered: 0, failed: 0, skipped: 0, other: 0 }
  const failures = []
  for (const message of messages) {
    for (const receipt of message.deliveries || []) {
      counts.targets++
      switch (receipt.status) {
        case 'working': counts.started++; break
        case 'delivered': counts.delivered++; break
        case 'skipped': counts.skipped++; break
        case 'failed':
          counts.failed++
          failures.push({ id: message.id, name: receipt.name, reason: receipt.reason || '' })
          break
        default: counts.other++
      }
    }
  }
  return { counts, failures }
}
module.exports = { summarize }
