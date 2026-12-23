'use strict'

const { randomBytes } = require('node:crypto')
const { posix } = require('node:path')

function render(webview, extensionUri) {
  const asset = name => webview.asWebviewUri(extensionUri.with({ path: posix.join(extensionUri.path, name) }))
  const nonce = randomBytes(18).toString('base64')
  const source = webview.cspSource

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${source}; font-src ${source}; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none';">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ekko · 项目频道</title>
  <link rel="stylesheet" href="${asset('node_modules/@vscode/codicons/dist/codicon.css')}">
  <link rel="stylesheet" href="${asset('media/chat.css')}">
</head>
<body>
  <header>
    <span class="brand">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="26" height="26">
        <path d="M9 5 2 12 9 19M15 5 8 12 15 19M21 5 14 12 21 19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>ekko
    </span>
    <span class="tab">项目频道</span>
  </header>
  <main>
    <aside aria-label="项目成员">
      <div class="bar"><i aria-hidden="true" class="codicon codicon-folder"></i><strong id="project"></strong></div>
    </aside>
    <div id="canvas">
      <section id="chat" aria-label="聊天">
        <div class="bar">
          <span class="hash">#</span><strong id="channel"></strong><small>全量记录</small>
        </div>
        <div id="feed" tabindex="0" aria-label="频道记录">
          <div id="log" role="log" aria-live="polite"></div>
          <div id="empty">正在连接项目…</div>
        </div>
      </section>
    </div>
  </main>
  <script nonce="${nonce}" src="${asset('media/chat.js')}"></script>
</body>
</html>`
}

module.exports = { render }
