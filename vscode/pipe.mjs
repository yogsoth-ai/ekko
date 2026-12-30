import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function pipe(kind, id) {
  const key = JSON.stringify([homedir(), id.toLowerCase()])
  return '\\\\.\\pipe\\ekko-' + kind + '-' + createHash('sha256').update(key).digest('hex')
}

export function pipeFor(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw Error('Expected a session UUID, got: ' + id)
  return pipe('session', id)
}

export function workspacePipe(root) {
  return pipe('workspace', resolve(root))
}
