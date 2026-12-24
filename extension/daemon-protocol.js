'use strict'

const PROTOCOL_VERSION = 1
const MAX_FRAME_BYTES = 2 * 1024 * 1024
const CLIENT_TYPES = new Set([
  'hello',
  'rpc',
  'subscribe',
  'unsubscribe',
  'attach',
  'detach',
  'focus',
  'input',
  'resize',
  'ping',
  'shutdown'
])

function encodeFrame(message) {
  return JSON.stringify(message) + '\n'
}

function isLegacyRequest(message) {
  return Boolean(
    message &&
    typeof message === 'object' &&
    !Array.isArray(message) &&
    typeof message.token === 'string' &&
    message.request &&
    typeof message.request === 'object' &&
    !message.type
  )
}

function isClientFrame(message) {
  return Boolean(
    message &&
    typeof message === 'object' &&
    !Array.isArray(message) &&
    typeof message.type === 'string' &&
    CLIENT_TYPES.has(message.type)
  )
}

function createLineDecoder(onMessage, onError, { maxBytes = MAX_FRAME_BYTES } = {}) {
  let buffer = ''
  let failed = false
  return function push(chunk) {
    if (failed) return
    buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    if (Buffer.byteLength(buffer, 'utf8') > maxBytes) {
      failed = true
      buffer = ''
      onError?.(Object.assign(new Error('frame exceeds limit'), { code: 'ERR_FRAME_TOO_LARGE' }))
      return
    }
    let idx
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, '')
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      let parsed
      try {
        parsed = JSON.parse(line)
      } catch (error) {
        failed = true
        buffer = ''
        onError?.(Object.assign(new Error('invalid JSON frame: ' + error.message), { code: 'ERR_INVALID_JSON' }))
        return
      }
      onMessage(parsed)
      if (failed) return
    }
  }
}

module.exports = {
  PROTOCOL_VERSION,
  MAX_FRAME_BYTES,
  CLIENT_TYPES,
  encodeFrame,
  isLegacyRequest,
  isClientFrame,
  createLineDecoder
}
