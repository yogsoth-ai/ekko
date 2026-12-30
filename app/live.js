'use strict'

const { randomBytes } = require('node:crypto')
const { posix } = require('node:path')

exports.render = (webview, appUri) => {
  const asset = file => webview.asWebviewUri(appUri.with({ path: posix.join(appUri.path, 'media', file) }))
  const nonce = randomBytes(18).toString('base64')
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ekko · 项目频道</title>
  <link rel="stylesheet" href="${asset('chat.css')}">
  <link rel="stylesheet" href="${asset('live.css')}">
</head>
<body>
  <header>
    <span class="brand">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="26" height="26">
        <path d="M9 5 2 12 9 19M15 5 8 12 15 19M21 5 14 12 21 19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>ekko
    </span>
    <span class="tab">项目频道</span>
    <small id="status">正在连接…</small>
  </header>
  <main>
    <aside aria-label="当前会话">
      <div class="label">当前会话 <span id="count"></span></div>
      <div id="roster"></div>
      <small class="guide">仅保留本窗口最近 200 条消息</small>
    </aside>
    <div id="canvas">
      <section id="chat" aria-label="项目频道">
        <div class="bar">
          <span class="hash">#</span><strong id="project"></strong>
          <button id="rename" title="修改当前工作区的用户名" aria-label="修改用户名">
            <span id="username">user</span>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round">
              <path d="m4 15 12-12 5 5-12 12-6 1zM13 6l5 5"/>
            </svg>
          </button>
        </div>
        <div id="feed" tabindex="0" aria-label="会话消息">
          <div id="log" role="log" aria-live="polite"></div>
          <div id="empty" hidden>发消息给所有成员，或用 @ 指定收件人</div>
        </div>
        <div class="compose">
          <div id="picker" role="listbox" aria-label="选择收件人" hidden></div>
          <div class="box">
            <div class="editor-wrap">
              <pre id="draftHighlight" aria-hidden="true"></pre>
              <textarea id="draft" rows="2" aria-label="聊天输入" aria-autocomplete="list" aria-controls="picker"
                aria-describedby="hint" placeholder="输入消息，@ 指定成员" spellcheck="false"></textarea>
            </div>
            <div class="actions">
              <button id="at" aria-label="选择收件人" title="选择收件人">@</button>
              <small id="hint" role="status"></small>
              <small class="keys">Enter 换行　Ctrl + Enter 发送</small>
              <button id="go" class="primary" disabled title="Ctrl + Enter 发送" aria-keyshortcuts="Control+Enter">发送</button>
            </div>
          </div>
        </div>
      </section>
    </div>
  </main>
  <script nonce="${nonce}" src="${asset('mentions.js')}"></script>
  <script nonce="${nonce}" src="${asset('highlight.js')}"></script>
  <script nonce="${nonce}" src="${asset('live.js')}"></script>
</body>
</html>`
}
