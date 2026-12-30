'use strict'

// Only xterm responses that our headless terminal handles independently.
// CSI keyboard input, unknown controls and bracketed paste stay intact.
const reply = /^\x1b(?:\[(?:[IO]|0n|\??\d+;\d+R|[?>][\d;]+c|\?\d+u|\?\d+;[0-4]\$y)|P>\|xterm\.js\([\w.+-]+\)\x1b\\|\](?:1[012]|4;\d+);rgb:[\da-fA-F]{1,4}\/[\da-fA-F]{1,4}\/[\da-fA-F]{1,4}(?:\x07|\x1b\\))$/
const prefix = /^\x1b(?:\[[\d;?>$]*|(?:P|\])[^\x00-\x1f]*\x1b?)?$/

class TerminalReplies {
  constructor(forward) {
    this.forward = forward
    this.tail = ''
    this.paste = false
  }
  push(data) {
    clearTimeout(this.timer)
    let out = ''
    for (const c of data) {
      if (!this.tail && c !== '\x1b') {
        out += c
        continue
      }
      this.tail += c
      if (!this.paste && reply.test(this.tail)) {
        this.tail = ''
        continue
      }
      if (this.tail.length < 256 && (this.paste ? '\x1b[201~'.startsWith(this.tail) : prefix.test(this.tail))) {
        if (this.tail !== '\x1b[201~') continue
      }
      if (this.tail === '\x1b[200~') this.paste = true
      if (this.tail === '\x1b[201~') this.paste = false
      // A second Escape can start a new sequence after a literal Escape.
      const next = this.tail.endsWith('\x1b') ? '\x1b' : ''
      out += this.tail.slice(0, this.tail.length - next.length)
      this.tail = next
    }
    if (out) this.forward(out)
    if (this.tail) this.timer = setTimeout(() => {
      const tail = this.tail
      this.tail = ''
      this.forward(tail)
    }, 40)
  }
  dispose() {
    clearTimeout(this.timer)
    this.tail = ''
  }
}

module.exports = {TerminalReplies}
