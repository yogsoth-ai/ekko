'use strict'

const { startDaemon } = require('./daemon')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (key === '--root' || key === '--pipe' || key === '--extension-root') {
      out[key.slice(2)] = argv[++i]
    }
  }
  return out
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (!opts.root) {
    console.error('ekko-daemon: --root is required')
    process.exit(2)
  }
  const daemon = await startDaemon({
    root: opts.root,
    pipe: opts.pipe,
    extensionRoot: opts['extension-root'] || __dirname
  })
  const stop = async () => {
    try { await daemon.close() } finally { process.exit(0) }
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

if (require.main === module) {
  main().catch(error => {
    console.error('ekko-daemon:', error.message)
    process.exit(1)
  })
}

module.exports = { parseArgs, main }
