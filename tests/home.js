const { after } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

// Each test process needs its own endpoint directory, separate from running editors.
const home = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'ekko-'))
delete process.env.EKKO_WINDOW_ID
delete process.env.EKKO_BASH_PID
process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'] = home
after(() => fs.rmSync(home, { recursive: true, force: true }))
