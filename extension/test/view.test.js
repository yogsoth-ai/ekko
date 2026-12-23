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
  assert.deepEqual(assets.filter(asset => /\/(chat\.js|chat\.css|codicon\.css)$/.test(asset)).sort(), [
    'https://vscode-resource.test/demo%20folder/ekko/media/chat.css',
    'https://vscode-resource.test/demo%20folder/ekko/media/chat.js',
    'https://vscode-resource.test/demo%20folder/ekko/node_modules/@vscode/codicons/dist/codicon.css',
  ])
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1]
  assert.match(csp, /default-src 'none'/)
  assert.match(csp, /style-src https:\/\/vscode-resource\.test;/)
  assert.match(csp, /font-src https:\/\/vscode-resource\.test;/)
  const nonce = csp.match(/script-src 'nonce-([\w+/=-]{22,})'/)[1]
  assert.ok(html.match(/<script[^>]+>/)[0].includes('nonce="' + nonce + '"'))
  assert.ok(!render(webview, extension).includes(nonce))
})
