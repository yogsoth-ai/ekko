import { createHash } from 'node:crypto'
import { homedir } from 'node:os'

export function pipeFor(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
    throw Error('Expected a session UUID, got: ' + id)
  }
  const key = JSON.stringify([homedir(), id.toLowerCase()])
  return '\\\\.\\pipe\\ekko-session-' + createHash('sha256').update(key).digest('hex')
}
