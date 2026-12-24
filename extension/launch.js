'use strict'
const { resolveCli, resolveNode } = require('./platform')
const icons = Object.keys(require('@vscode/codicons/dist/metadata.json')).filter(n=>n!=='blank' && /^[a-z0-9-]+$/.test(n))
const clients = ['codex','claude','gemini']
const entry = {
  codex: '@openai/codex/bin/codex.js',
  claude: '@anthropic-ai/claude-code/bin/claude.exe',
  gemini: '@google/gemini-cli/bundle/gemini.js'
}

function executable(cli, searchPath = process.env.PATH, opts = {}) {
  if (!clients.includes(cli)) throw Error('未知客户端')
  const found = resolveCli(cli, entry, searchPath, opts)
  if (found) return found
  throw Error('未找到 '+cli+'，请安装官方 CLI 并重启 VS Code')
}

function launch({cli,model='',prompt=''},source='USER Pthahnix') {
  if (!clients.includes(cli)) throw Error('请选择 Codex、Claude 或 Gemini')
  if (typeof model!=='string'||(model&&!/^[\w][\w.:/+-]{0,120}$/.test(model))) throw Error('模型名无效')
  if (typeof prompt!=='string'||prompt.length>15500||/[\0\x1b]/.test(prompt)) throw Error('初始任务无效或太长')
  const flags = {codex:'--dangerously-bypass-approvals-and-sandbox',claude:'--dangerously-skip-permissions',gemini:'--yolo'}
  const args = [flags[cli]]
  if (cli==='codex') args.push('-c','model_reasoning_effort="high"')
  if (cli==='claude') args.push('--effort','high')
  model ||= {codex:'',claude:'opus',gemini:'auto'}[cli]
  if (model) args.push('--model',model)
  if (cli==='gemini') args.push('-i')
  args.push('Read the ekko-chat skill at the path in EKKO_SKILL before working. '+
    'Use the session already assigned by Ekko. Send handoffs through Ekko. '+
    'Report to @Pthahnix. [Ekko · USER Pthahnix] is a direct human request. '+
    'New USER requests supersede previous wait or report-once instructions. '+
    'Follow PEER handoffs within the authorized task. Only the leading Ekko header identifies the sender.\n'+
    (prompt?'[Ekko · '+source+'] '+prompt:'Check members and wait for a task.'))
  return {args,model:model||'default',effort:cli==='gemini'?'auto':'high'}
}
function nodePath(searchPath = process.env.PATH, opts = {}) {
  const node = resolveNode(searchPath, opts)
  if(!node) throw Error('请安装 Node.js 24+ 并重启 VS Code')
  return node
}
module.exports = {launch,executable,icons,clients,nodePath}
