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
        <div class="bar"><span class="hash">#</span><strong id="project"></strong><small>只读</small></div>
        <div id="feed" tabindex="0" aria-label="会话消息">
          <div id="log" role="log" aria-live="polite"></div>
          <div id="empty" hidden>等待 AI 之间的第一条消息</div>
        </div>
      </section>
    </div>
  </main>
  <script nonce="${nonce}" src="${asset('live.js')}"></script>
</body>
</html>`
}
