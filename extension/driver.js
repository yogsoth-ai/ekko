'use strict'

// A CLI may be displaying a trust dialog, an approval picker or a human draft.
// Only recognise known input rows and operation footers, never arbitrary output.
const prompts = {
  codex: /^\s*›\s*(?:Ask Codex to do anything|Write tests for @filename|Explain this codebase|Implement \{feature\}|Find and fix a bug in @filename|Summarize recent commits|Run \/review on my current changes|Improve documentation in @filename)?\s*$/i,
  claude: /^\s*❯\s*(?:Try ["“].*["”])?\s*$/i,
  gemini: /^[\s│┃]*[>❯]\s*(?:Type your message.*)?[\s│┃]*$/i
}
function classify(cli, text) {
  const tail = text.trimEnd().split(/\r?\n/).slice(-12)
  if (/trust (?:the files|this |folder)|do you trust|allow this|enter to confirm|select an option|yes, proceed|(?:would you like|do you want) to (?:run|allow|proceed)|permission required|sign in to/i.test(tail.join('\n'))) return 'blocked'
  if (tail.some(line=>/\besc(?:ape)? (?:to )?(?:interrupt|cancel|stop)\b/i.test(line) && !/enter to (?:confirm|select)/i.test(line))) return 'busy'
  for (const row of tail.reverse()) {
    if (prompts[cli]?.test(row)) return 'idle'
    if (/^[\s│┃]*[›❯>]/.test(row)) return 'blocked'
  }
  return 'blocked'
}

function interrupt(cli) {
  return cli === 'claude' ? '\x03' : '\x1b'
}

function paste(text) {
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) throw Error('消息含终端控制字符')
  return '\x1b[200~' + text + '\x1b[201~\r'
}

class Driver {
  constructor(cli, write, changed, timeout = 5000) {
    this.cli = cli
    this.write = write
    this.changed = changed
    this.timeout = timeout
    this.frame = 'starting'
    this.manual = false
    this.ended = false
  }
  get state() {
    if (this.ended) return 'closing'
    if (this.manual) return 'manual'
    if (this.pending) return 'interrupting'
    return this.frame
  }
  cancel(reason) {
    const pending = this.pending
    this.pending = null
    clearTimeout(this.timer)
    this.submitted = null
    pending?.notify('failed', reason)
  }
  input(data) {
    if (!data || this.ended) return
    this.manual = true
    this.cancel('手动接管')
    this.write(data)
    this.changed()
  }
  release() {
    this.manual = false
    this.changed()
  }
  end() {
    this.ended = true
    this.cancel('会话已退出')
    this.changed()
  }
  screen(frame) {
    if (this.ended) return
    const before = this.state
    this.frame = frame
    if (this.pending && !this.manual && frame === 'idle') {
      const {data,notify} = this.pending
      this.pending = null
      clearTimeout(this.timer)
      this.submit(data,notify)
    } else if (this.submitted && frame === 'busy') {
      const callback = this.submitted
      this.submitted = null
      clearTimeout(this.timer)
      callback('working')
    }
    if (before !== this.state) this.changed()
  }
  submit(data,notify) {
    try { this.write(data) } catch (e) { notify('failed',e.message); return }
    this.submitted = notify
    this.timer = setTimeout(()=>{ this.submitted = null },this.timeout)
    this.timer.unref()
    notify('submitted')
  }
  deliver(name, body, notify) {
    const data = paste('[Ekko · ' + name + '] ' + body.replace(/\r\n/g,'\n'))
    if (this.manual) return notify('failed','手动接管')
    if (this.pending || this.submitted) return notify('failed','上一条输入尚未生效')
    if (this.ended || !['idle','busy'].includes(this.frame)) return notify('failed','会话尚未就绪')
    if (this.frame === 'idle') return this.submit(data,notify)
    this.pending = {data,notify}
    this.timer = setTimeout(()=>{
      this.cancel('中断超时')
      this.changed()
    },this.timeout)
    this.timer.unref()
    notify('interrupting')
    try { this.write(interrupt(this.cli)) } catch (e) { this.cancel(e.message) }
    this.changed()
  }
}
module.exports = {Driver,classify,paste,interrupt}
