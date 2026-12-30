'use strict'

// A CLI may be displaying a trust dialog, an approval picker or a human draft.
// Only recognise known input rows and operation footers, never arbitrary output.
const prompts = {
  codex: /^\s*›\s*(?:Ask Codex to do anything|Write tests for @filename|Explain this codebase|Implement \{feature\}|Find and fix a bug in @filename|Summarize recent commits|Run \/review on my current changes|Improve documentation in @filename)?\s*$/i,
  claude: /^\s*❯\s*(?:Try ["“].*["”])?\s*$/i,
  gemini: /^[\s│┃]*[>❯*]\s*(?:Type your message.*)?[\s│┃]*$/i
}
const approval = /trust (?:the files|this |folder)|do you trust|allow (?:this|execution)|enter to (?:confirm|select)|select an option|yes, proceed|(?:would you like|do you want) to (?:run|allow|proceed)|permission required|sign in to|waiting for (?:your )?approval|^\s*(?:[❯›>]\s*)?\d+[.)]\s*(?:approve|deny|allow|reject|yes|no)\b/im
const busy = /\besc(?:ape)? (?:to )?(?:interrupt|cancel|stop)\b/i

function geminiBox(rows, i, end=i+1) {
  if (!rows[end+1]?.includes('/model')) return false
  const top=rows[i-1]?.trim(), bottom=rows[end]?.trim()
  return (/^▄{3,}/.test(top) && /^▀{3,}/.test(bottom)) ||
    (/^─{3,}$/.test(top) && top===bottom)
}

function geminiPrompt(rows, i, end=i+1) {
  if (/^[\s│┃]*[>❯]/.test(rows[i])) return true
  if (!/^\s*\*/.test(rows[i]) || !geminiBox(rows,i,end)) return false
  // The thin VS Code layout can put a shortcut hint below the mode label.
  const mode=rows[i-2]?.trim() || rows[i-3]?.trim()
  return /^YOLO\b/.test(mode) ||
    (/^\s*─{3,}/.test(rows[i-1]) && /^\s*YOLO\b/.test(rows[i-4]) && !rows[i-3]?.trim())
}

function classify(cli, text, cursor) {
  const rows = text.trimEnd().split(/\r?\n/)
  const tail = rows.slice(-12)
  if (approval.test(tail.join('\n'))) return 'blocked'
  const index = rows.findLastIndex((line,i)=>cli==='gemini' ? geminiPrompt(rows,i) : /^[\s│┃]*[›❯>]/.test(line))
  if (index < 0) return tail.length === 1 && busy.test(tail[0]) ? 'busy' : 'blocked'
  if (index < rows.length - 7 || !prompts[cli]?.test(rows[index])) return 'blocked'
  // Gemini may park the cursor in the footer after redrawing a cancelled request.
  if (cursor !== undefined && cli === 'codex' && cursor !== index) return 'blocked'
  if (cursor !== undefined && cli === 'gemini' && cursor !== index &&
      !(cursor===rows.length-1 && geminiBox(rows,index))) return 'blocked'
  if (cli === 'claude' && cursor !== undefined && !/^[─━]{3,}/.test(rows[index+1]?.trim() || '')) return 'blocked'
  // A quoted empty prompt and busy footer can both be part of a multiline draft.
  if (cli === 'claude' && index > 0 && !/^[─━]{3,}/.test(rows[index-1].trim()) && composer(cli,text)) return 'blocked'
  if (tail.some(line=>busy.test(line))) return 'busy'
  return 'idle'
}

function interrupt() {
  return '\x1b'
}

// Quoted terminal output can contain its own ❯ rows. Only a prompt
// immediately below Claude's divider starts the active input.
function claudeStart(lines) {
  return lines.findLastIndex((line,i)=>/^\s*❯/.test(line) && /^\s*[─━]{3,}/.test(lines[i-1] || ''))
}

function composer(cli, text) {
  const lines = text.trimEnd().split(/\r?\n/)
  const border = cli === 'claude' ? /^\s*[─━]{3,}/ : /^\s*[▀─]{3,}/
  const end = lines.findLastIndex(line=>border.test(line))
  if (end < 1 || lines.length - end > 7 || approval.test(lines.slice(end).join('\n'))) return
  // A newer prompt below the box makes a historical echo ambiguous.
  if (cli==='claude' && lines.slice(end+1).some(line=>/^\s*❯/.test(line))) return
  if (cli==='gemini' && !lines[end+1]?.includes('/model')) return
  const rows = lines.slice(0,end)
  const start = cli==='claude' ? claudeStart(rows) : rows.findLastIndex((line,i)=>geminiPrompt(lines,i,end))
  if (start < 0 || !/^\s*[─━▄]{3,}/.test(lines[start-1] || '')) return
  if (cli==='gemini' && end===start+1 && prompts.gemini.test(lines[start])) return ''
  return lines.slice(start,end).join('\n').replace(/^\s*[❯>*]\s*/, '').trim()
}
const interruptedDraft = '打断后输入框仍有内容，未清空、未重发，请检查终端'
const collapsedPaste = '粘贴内容已折叠，无法核对全文，未发送回车'
const compact = s=>s.replace(/\s+/gu,'')
// A visible draft can arm Enter, but only the receiving agent can attest
// that the CLI actually handed it a new, direct human message.
function humanDraft(cli,text) {
  const draft = cli==='codex'
    ? text.trimEnd().split(/\r?\n/).slice(-7).findLast(line=>/^\s*›/.test(line))?.replace(/^\s*›\s*/,'')
    : composer(cli,text)
  return !!draft && !/^(?:\/|\[Ekko · |\[Pasted text\b)/i.test(draft)
}
function matchesDraft(cli, text, expected) {
  if (!expected) return false
  const draft = composer(cli,text)
  if (!draft) return false
  if (cli === 'gemini' && draft === '[Pasted Text: ' + expected.length + ' chars]') return true
  // A collapsed Claude chip reveals only line counts, not the pending text.
  return compact(draft) === compact(expected)
}

function paste(text) {
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) throw Error('消息含终端控制字符')
  return '\x1b[200~' + text + '\x1b[201~\r'
}

class Driver {
  constructor(cli, write, changed, {timeout = 5000, initialTask} = {}) {
    this.cli = cli
    this.lastTask = initialTask
    this.starting = cli==='claude' && !!initialTask
    this.write = write
    this.changed = changed
    this.timeout = timeout
    this.frame = 'starting'
    this.manual = false
    this.guard = null
    this.inputEpoch = 0
    this.ended = false
  }
  get state() {
    if (this.ended) return 'closing'
    if (this.manual) return 'manual'
    if (this.guard) return 'input_guard'
    if (this.pending) return this.pending.phase==='interrupt' ? 'interrupting' : 'submitting'
    return this.frame
  }
  clear() {
    const pending = this.pending
    this.pending = null
    clearTimeout(this.timer)
    clearTimeout(this.enter)
    clearTimeout(this.settle)
    return pending
  }
  get detail() {
    if (this.state === 'input_guard') return this.guard === 'release'
      ? '等待交还后的空闲空框' : '输入保护中，自动投递已暂停'
    if (this.state !== 'blocked') return ''
    return this.blockedReason || '打开终端检查确认、登录或未识别的输入框'
  }
  cancel(reason) {
    const pending = this.clear()
    if (!pending) return
    this.frame = 'blocked'
    // Keep only the last delivery stage. Never expose terminal text in the roster.
    const stages = {
      interrupt: reason === interruptedDraft ? reason : '打断后未粘贴消息，请检查终端',
      paste: reason === collapsedPaste ? reason : '未确认完整粘贴，未发送回车',
      writing: '终端写入未确认，请检查后再操作',
      submitted: '已发送回车，未确认开始，请先查看终端',
    }
    this.blockedReason = reason === '输入框需要确认' ? '终端正在等待确认，请检查终端' : stages[pending.phase]
    if (pending.phase === 'submitted') pending.notify('unconfirmed', stages.submitted)
    else pending.notify('failed',reason)
    this.changed()
  }
  input(data) {
    if (!data || this.ended) return
    this.inputEpoch++
    const submit = data==='\r' && this.hasDraft && !this.pasting
    this.hasDraft=false
    for (const mark of data.matchAll(/\x1b\[20([01])~/g)) this.pasting=mark[1]==='0'
    const menuKey = /^(?:\x1b\[[AB]|\r)+$/.test(data)
    const startup = this.starting && (this.startupMenu || this.frame==='starting' || this.guard==='startup')
    // A key on either display invalidates any outstanding handback.
    if (startup && menuKey && (!this.guard || this.guard==='startup')) this.guard='startup'
    else if (/^[\x08\x15\x7f]$/.test(data)) this.guard='erase'
    else if ((!this.guard || this.guard==='menu') && menuKey && this.modal) this.guard='menu'
    else if (submit) this.guard='sent'
    else this.guard='editing'
    this.blockedReason = ''
    // A quick release must not paste or interrupt using the pre-input screen.
    this.frame = 'blocked'
    if (this.guard!=='startup') this.lastTask = null
    const pending = this.clear()
    this.write(data)
    this.changed()
    if (pending && pending.phase !== 'submitted') {
      try { pending.notify('failed','输入保护') }
      catch (error) { console.warn('Ekko receipt:', error.message) }
    }
  }
  confirmHumanTurn() {
    if (this.ended || this.manual || this.guard!=='sent') return false
    this.manual=true
    this.guard=null
    this.changed()
    return true
  }
  release() {
    if (this.ended || (!this.manual && !this.guard)) return
    this.manual = false
    this.inputEpoch++
    this.guard = 'release'
    this.hasDraft = false
    this.frame = 'blocked'
    this.changed()
  }
  end() {
    if (this.ended) return
    this.ended = true
    this.cancel('会话已退出')
    this.changed()
  }
  screen(frame, text='') {
    if (this.ended) return
    const before = this.state
    const modal = this.modal = approval.test(text.trimEnd().split('\n').slice(-12).join('\n'))
    if (modal && this.guard==='sent') this.guard='editing'
    this.hasDraft = !this.manual && !modal && frame==='blocked' &&
      (this.guard==='editing' || this.guard==='erase') && humanDraft(this.cli,text)
    if (!modal && !this.manual && !this.pasting && (
      (this.guard==='startup' && frame==='busy') ||
      (frame==='idle' && ['release','erase','menu','startup'].includes(this.guard))
    )) this.guard=null
    this.frame = frame
    if (frame !== 'blocked') this.blockedReason = ''
    if (frame==='busy' || frame==='idle') this.starting = false
    this.startupMenu = this.starting && frame==='blocked' && text.includes('enter to confirm') && (
      (text.includes('Trust this folder?') && text.includes('Yes, I trust this folder')) ||
      (text.includes('WARNING: Claude Code running in Bypass Permissions mode') && text.includes('Yes, I accept')))
    const p = this.pending
    if (p && !this.manual) {
      if (p.phase==='interrupt') {
        clearTimeout(this.settle)
        if (frame==='idle') {
          // Claude may paint an empty row before it restores the interrupted input.
          if(this.cli==='claude' && this.lastTask && !p.cleared) {
            this.settle=setTimeout(()=>{
              if(this.pending===p && !this.manual && this.frame==='idle') this.submit(p)
            },120)
            this.settle.unref()
          } else this.submit(p)
        } else if (frame==='blocked') {
          if (modal) return this.cancel('输入框需要确认')
          if (this.cli==='claude' && matchesDraft('claude',text,this.lastTask)) {
            if (p.cleared) return
            p.cleared = true
            this.write('\x03')
          } else if (composer(this.cli,text)) {
            this.cancel(this.cli==='claude' ? interruptedDraft : '输入框有草稿或需要确认')
          }
        }
      } else if (p.phase==='paste') {
        // Ignore approval words inside our own paste, but never submit through
        // a prompt above the composer. The footer is checked by composer().
        if (this.cli==='claude') {
          const lines = text.trimEnd().split(/\r?\n/)
          const start = claudeStart(lines)
          // A wrapped paste can occupy the entire tail used by classify().
          if (start < 0 ? modal : approval.test(lines.slice(0,start).slice(-12).join('\n')))
            return this.cancel('输入框需要确认')
        }
        if (matchesDraft(this.cli,text,p.text)) {
          if(this.cli==='claude') return this.commit(p,'\r')
          if (!this.enter) {
            // Gemini CLI ignores Enter during the first 40 ms after a paste.
            this.enter = setTimeout(()=>{
              if (this.pending===p && p.phase==='paste' && !this.manual) this.commit(p,'\r')
            },65)
            this.enter.unref()
          }
        } else {
          clearTimeout(this.enter)
          this.enter = null
          // A repaint can expose only the beginning of our paste. Wait for
          // the whole composer before sending Enter, keeping the original deadline.
          const draft = frame==='blocked' && composer(this.cli,text)
          if (this.cli==='claude' && draft && /^\[Pasted text #\d+(?: \+\d+ lines?)?\]$/i.test(draft))
            return this.cancel(collapsedPaste)
          const partial = this.cli==='claude' && draft && compact(p.text).startsWith(compact(draft))
          if (!partial && (modal || draft)) this.cancel('无法确认粘贴内容')
        }
      } else if (p.phase==='submitted' && frame==='busy') {
        this.clear()
        p.notify('working')
      }
    }
    if (before!==this.state) this.changed()
  }
  commit(p, data) {
    p.phase = 'writing'
    this.write(data,error=>{
      if (this.pending!==p || this.ended || this.manual) return
      if (error) return this.cancel(error.message)
      this.lastTask = p.text
      p.phase = 'submitted'
      p.notify('submitted')
      this.changed()
    })
  }
  startDeadline(p) {
    clearTimeout(this.timer)
    this.timer = setTimeout(()=>{
      if (this.pending!==p) return
      if (p.phase==='paste') return this.cancel('粘贴内容未确认，未发送回车')
      if (p.phase==='writing') return this.cancel('等待写入确认超时，发送结果未知，请检查终端')
      this.cancel('终端响应超时')
    },this.timeout)
    this.timer.unref()
  }
  submit(p) {
    // Both CLIs can consume an inline Enter before the pasted text is ready.
    if (this.cli==='gemini' || this.cli==='claude') {
      // Only a new paste gets a fresh deadline. Redraws never extend it.
      this.startDeadline(p)
      p.phase = 'paste'
      this.write(p.data.slice(0,-1))
    } else this.commit(p,p.data)
  }
  deliver(source, body, notify) {
    const text = '[Ekko · ' + source + '] ' + body.replace(/\r\n/g,'\n')
    const data = paste(text)
    if (this.manual) return notify('failed','手动接管')
    if (this.guard || this.hasDraft) return notify('failed','输入保护')
    if (this.pending) return notify('failed','上一条输入尚未生效')
    if (this.ended || !['idle','busy'].includes(this.frame)) return notify('failed','会话尚未就绪')
    const p = this.pending = {data,text,notify,phase:'interrupt'}
    this.enter = null
    this.startDeadline(p)
    try {
      if (this.frame==='idle') this.submit(p)
      else {
        notify('interrupting')
        this.write(interrupt(this.cli))
      }
    } catch (error) { this.cancel(error.message) }
    this.changed()
  }
}
module.exports = {Driver,classify,paste,interrupt}
