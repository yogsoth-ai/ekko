'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { render } = require('../view')

test('the Webview allows only local styles, fonts and its own fresh script nonce', () => {
  const extension = { path: '/demo folder/ekko', with(changes) { return { ...this, ...changes } } }
  const webview = {
    cspSource: 'https://vscode-resource.test',
    asWebviewUri: uri => new URL(uri.path, 'https://vscode-resource.test'),
  }
  const html = render(webview, extension)
  const assets = Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g), match => match[1])
  assert.ok(assets.every(asset => asset.startsWith('https://vscode-resource.test/demo%20folder/ekko/')))
  assert.deepEqual(
    assets.filter(asset => /\/(chat\.js|chat\.css|codicon\.css|highlight\.js|icon-picker\.js|composer-helpers\.js|priority\.js)$/.test(asset)).sort(),
    [
      'https://vscode-resource.test/demo%20folder/ekko/media/chat.css',
      'https://vscode-resource.test/demo%20folder/ekko/media/chat.js',
      'https://vscode-resource.test/demo%20folder/ekko/media/composer-helpers.js',
      'https://vscode-resource.test/demo%20folder/ekko/media/highlight.js',
      'https://vscode-resource.test/demo%20folder/ekko/media/icon-picker.js',
      'https://vscode-resource.test/demo%20folder/ekko/media/priority.js',
      'https://vscode-resource.test/demo%20folder/ekko/node_modules/@vscode/codicons/dist/codicon.css',
    ]
  )
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1]
  assert.match(csp, /default-src 'none'/)
  assert.match(csp, /style-src https:\/\/vscode-resource\.test;/)
  assert.match(csp, /font-src https:\/\/vscode-resource\.test;/)
  assert.match(csp, /img-src https:\/\/vscode-resource\.test;/)
  const nonce = csp.match(/script-src 'nonce-([\w+/=-]{22,})'/)[1]
  const scripts = Array.from(html.matchAll(/<script[^>]+>/g), match => match[0])
  assert.ok(scripts.length >= 7)
  assert.ok(scripts.every(tag => tag.includes('nonce="' + nonce + '"')))
  assert.ok(!render(webview, extension).includes(nonce))
  assert.ok(html.includes('id="draftHighlight"'))
  assert.ok(html.includes('id="iconGrid"'))
  assert.ok(html.includes('id="shortcutToggle"'))
  assert.ok(html.includes('id="exportChannel"'))
  assert.ok(html.includes('id="editDraft"'))
  assert.ok(html.includes('media/discordian.css'))
  assert.ok(html.includes('media/quick-switcher.js'))
  assert.ok(html.includes('media/message-polish.js'))
  assert.ok(!html.includes('<datalist'))
})

test('render declares the bundled accent palette disabled by default', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const extension = { path: '/demo folder/ekko', with(changes) { return { ...this, ...changes } } }
  const webview = {
    cspSource: 'https://vscode-resource.test',
    asWebviewUri: uri => new URL(uri.path, 'https://vscode-resource.test'),
  }
  const html = render(webview, extension)
  assert.match(html, /<link[^>]+id="ekko-base-style"[^>]+data-palette="base"[^>]*>/i)
  const accentTag = html.match(/<link[^>]+data-palette="accent"[^>]*>/i)?.[0]
  assert.ok(accentTag, 'expected bundled accent stylesheet link')
  assert.ok(accentTag.includes('href="https://vscode-resource.test/demo%20folder/ekko/media/accent.css"'))
  assert.ok(accentTag.includes('media="not all"'))
  assert.match(accentTag, /\bdisabled\b/)
  const accentCss = fs.readFileSync(path.join(__dirname, '..', 'media', 'accent.css'), 'utf8')
  assert.match(accentCss, /--ekko-palette\s*:\s*accent\s*;/)
  assert.doesNotMatch(accentCss, /\b(width|height|padding|margin|font|display|visibility|opacity|pointer-events|position)\b/i)
  const baseCss = fs.readFileSync(path.join(__dirname, '..', 'media', 'chat.css'), 'utf8')
  assert.match(baseCss, /--ekko-palette\s*:\s*base\s*;/)
})

test('render safely encodes optional attachmentBase data attribute', () => {
  const extension = { path: '/demo/ekko', with(changes) { return { ...this, ...changes } } }
  const webview = {
    cspSource: 'https://vscode-resource.test',
    asWebviewUri: uri => new URL(uri.path, 'https://vscode-resource.test'),
  }
  const html = render(webview, extension, { attachmentBase: 'https://file+.vscode-resource.vscode-cdn.net/a"b/channel/attachments///' })
  assert.ok(html.includes('data-attachment-base="https://file+.vscode-resource.vscode-cdn.net/a&quot;b/channel/attachments"'))
})
