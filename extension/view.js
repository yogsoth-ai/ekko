'use strict'

const { randomBytes } = require('node:crypto')
const { posix } = require('node:path')

function escapeAttr(value) {
  return String(value || '').replace(/[&"'<>]/g, c => ({ '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' }[c]))
}

function render(webview, extensionUri, options = {}) {
  const asset = name => webview.asWebviewUri(extensionUri.with({ path: posix.join(extensionUri.path, name) }))
  const nonce = randomBytes(18).toString('base64')
  const source = webview.cspSource
  const baseAttr = options.attachmentBase ? ` data-attachment-base="${escapeAttr(String(options.attachmentBase).replace(/\/+$/, ''))}"` : ''

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${source}; style-src-elem ${source} 'unsafe-inline'; font-src ${source}; img-src ${source}; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none';">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ekko · 项目频道</title>
  <link rel="stylesheet" href="${asset('node_modules/@vscode/codicons/dist/codicon.css')}">
  <link id="ekko-base-style" rel="stylesheet" href="${asset('media/chat.css')}" data-palette="base">
  <link rel="stylesheet" href="${asset('media/discordian.css')}">
  <link id="ekko-palette-accent" rel="stylesheet" href="${asset('media/accent.css')}" media="not all" disabled data-palette="accent">
  <link rel="stylesheet" href="${asset('node_modules/@xterm/xterm/css/xterm.css')}">
  <link rel="stylesheet" href="${asset('media/native.css')}">
</head>
<body${baseAttr}>
  <header>
    <span class="brand">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="26" height="26">
        <path d="M9 5 2 12 9 19M15 5 8 12 15 19M21 5 14 12 21 19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>ekko
    </span>
    <span class="tab">项目频道</span>
    <span id="access" title="Ekko 启动的 Codex 和 Gemini 使用 YOLO，Claude Code 跳过权限确认">
      <i class="codicon codicon-unlock" aria-hidden="true"></i>最高权限启动
    </span>
  </header>
  <main>
    <aside aria-label="项目成员">
      <div class="bar"><i aria-hidden="true" class="codicon codicon-folder"></i><strong id="project"></strong></div>
      <button id="launch" class="outline" disabled title="启动 Agent">
        <i aria-hidden="true" class="codicon codicon-plus"></i><span>启动 Agent</span><small>/new</small>
      </button>
      <div class="label">当前会话 <span id="count"></span></div>
      <div id="roster"></div>
      <small class="guide">点击名字打开原终端<br>点击 @ 指定收件人</small>
    </aside>
    <div id="canvas">
      <section id="chat" aria-label="聊天">
        <div class="bar">
          <span class="hash">#</span><strong id="channel"></strong><small>全量记录</small>
          <button id="exportChannel" title="导出频道记录 (/export)" aria-label="导出频道记录"><i class="codicon codicon-export" aria-hidden="true"></i></button>
          <button id="paletteToggle" title="切换本面板配色" aria-label="切换本面板配色" aria-pressed="false"><i class="codicon codicon-color-mode" aria-hidden="true"></i></button>
        </div>
        <div id="feed" tabindex="0" aria-label="频道记录">
          <div id="log" role="log" aria-live="polite"></div>
          <div id="empty">正在连接项目…</div>
        </div>
        <div class="compose">
          <div id="notice" role="alert" hidden>
            <span id="error"></span>
            <button id="dismiss" aria-label="关闭提示"><i aria-hidden="true" class="codicon codicon-close"></i></button>
          </div>
          <div class="actions">
            <button id="slash">/ 命令</button>
            <button id="at">@ 选人</button>
            <button id="priority" title="拖入成员或按 Ctrl+Shift+U 选择加急对象" aria-keyshortcuts="Control+Shift+U">加急</button>
            <button id="pickFile" title="插入文件路径" aria-label="插入文件路径"><i aria-hidden="true" class="codicon codicon-file"></i></button>
            <button id="pickFolder" title="插入目录路径" aria-label="插入目录路径"><i aria-hidden="true" class="codicon codicon-folder-opened"></i></button>
            <button id="pasteImage" title="粘贴剪贴板图片 (Alt+V)" aria-label="粘贴剪贴板图片"><i aria-hidden="true" class="codicon codicon-file-media"></i></button>
            <button id="editDraft" title="在原生 VS Code 编辑器中起草 (Ctrl+Alt+M)" aria-label="在原生编辑器中起草" aria-keyshortcuts="Control+Alt+M"><i aria-hidden="true" class="codicon codicon-edit"></i></button>
            <select id="audience" aria-label="投递方式">
              <option value="">自动</option>
              <option value="note">仅记录</option>
              <option value="all">广播 · 忙时跳过</option>
              <option value="queue">广播 · 忙时排队</option>
            </select>
            <small id="hint"></small>
          </div>
          <div id="picker" role="listbox" aria-label="补全" hidden></div>
          <div class="box">
            <span class="prompt" aria-hidden="true">›</span>
            <div class="editor-wrap">
              <pre id="draftHighlight" aria-hidden="true"></pre>
              <textarea id="draft" rows="2" aria-label="聊天输入" aria-autocomplete="list" aria-controls="picker" placeholder="公开提问，或 @ 指定会话" spellcheck="false"></textarea>
            </div>
            <button id="go" class="primary" disabled title="发送 (Ctrl+Enter)" aria-label="发送">
              <i aria-hidden="true" class="codicon codicon-arrow-right"></i>
            </button>
          </div>
        </div>
      </section>
      <section id="native" aria-label="内嵌终端" hidden>
        <div class="bar">
          <i class="codicon codicon-terminal" aria-hidden="true"></i>
          <strong id="terminalName"></strong><small id="terminalState"></small>
          <button id="showOriginal" aria-label="打开原终端" title="打开原终端"><i class="codicon codicon-link-external" aria-hidden="true"></i></button>
          <button id="hideNative" aria-label="收起终端，返回频道" title="收起终端，返回频道"><i class="codicon codicon-close" aria-hidden="true"></i></button>
        </div>
        <div id="terminal"></div>
      </section>
    </div>
  </main>
  <footer>
    <i class="codicon codicon-account" aria-hidden="true"></i><span id="user"></span>
    <button id="shortcutToggle" type="button" class="shortcut-toggle" title="切换发送快捷键（Ctrl+Enter / Enter）">Ctrl+Enter 发送</button>
    <span id="shortcutHint">↑ ↓ 输入历史　·　Ctrl + Enter 发送　·　Enter 换行</span>
  </footer>
  <dialog id="panel" aria-labelledby="title">
    <form id="settings" autocomplete="off">
      <div class="buttons">
        <strong id="title"></strong>
        <button id="cancel" type="button" aria-label="取消"><i aria-hidden="true" class="codicon codicon-close"></i></button>
      </div>
      <label id="cliField">客户端
        <select id="cli">
          <option value="codex">Codex</option>
          <option value="claude">Claude Code</option>
          <option value="gemini">Gemini CLI</option>
        </select>
      </label>
      <label>项目内名称<input id="nick" required spellcheck="false" autofocus></label>
      <label>终端图标
        <span class="icon-field">
          <span id="sample"></span><input id="icon" required placeholder="搜索或选择终端图标" spellcheck="false">
        </span>
      </label>
      <div id="iconGrid" class="icon-grid" role="group" aria-label="终端图标网格"></div>
      <label id="modelField">模型<input id="model" spellcheck="false"></label>
      <label id="promptField">初始任务
        <textarea id="prompt" rows="4" placeholder="可选。支持多行，Ctrl + Enter 提交"></textarea>
      </label>
      <small id="info"></small>
      <span id="problem" role="alert" hidden></span>
      <button id="save" type="submit" class="primary"></button>
    </form>
  </dialog>
  <dialog id="confirm" aria-labelledby="confirmTitle">
    <form>
      <strong id="confirmTitle"></strong>
      <span id="confirmText"></span>
      <div class="buttons">
        <button type="button" id="back" autofocus>取消</button>
        <button type="submit" id="proceed" class="primary"></button>
      </div>
    </form>
  </dialog>
  <script nonce="${nonce}" src="${asset('media/mentions.js')}"></script>
  <script nonce="${nonce}" src="${asset('media/priority.js')}"></script>
  <script nonce="${nonce}" src="${asset('media/highlight.js')}"></script>
  <script nonce="${nonce}" src="${asset('media/icon-picker.js')}"></script>
  <script nonce="${nonce}" src="${asset('media/composer-helpers.js')}"></script>
  <script nonce="${nonce}" src="${asset('media/quick-switcher.js')}"></script>
  <script nonce="${nonce}" src="${asset('media/message-polish.js')}"></script>
  <script nonce="${nonce}" src="${asset('media/chat.js')}"></script>
  <script nonce="${nonce}" src="${asset('node_modules/@xterm/xterm/lib/xterm.js')}"></script>
  <script nonce="${nonce}" src="${asset('node_modules/@xterm/addon-fit/lib/addon-fit.js')}"></script>
  <script nonce="${nonce}" src="${asset('media/native.js')}"></script>
</body>
</html>`
}

module.exports = { render }
