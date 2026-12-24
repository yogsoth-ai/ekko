'use strict'
const path=require('node:path')
const theme=require('./theme-tokens')

function attachComposer(api,panel,root,dispatch) {
  let disposed=false, revision=0
  const send=msg=>{if(!disposed) return panel.webview.postMessage(msg)}
  async function syncTheme() {
    const version=++revision
    try {
      const variables=await theme.readThemeTokens(api)
      if(version===revision) await send({type:'themeTokens',variables})
    } catch(error) {
      if(!disposed && version===revision) console.warn('Ekko theme:',error.message)
    }
  }
  async function save() {
    const uri=await api.window.showSaveDialog({
      defaultUri:api.Uri.file(path.join(root,'ekko-channel.md')),
      filters:{Markdown:['md']},saveLabel:'导出频道'
    })
    if(!uri || disposed) return
    const outPath=uri.fsPath
    if(uri.scheme!=='file' || typeof outPath!=='string' || !path.isAbsolute(outPath) ||
       outPath.includes('\0') || !/\.md$/i.test(outPath)) throw Error('请选择本地 Markdown 文件 (.md)')
    const {bytes}=await dispatch({type:'export',outPath})
    return send({type:'exported',outPath,bytes})
  }
  const subscriptions=[
    api.window.onDidChangeActiveColorTheme?.(syncTheme),
    api.workspace?.onDidChangeConfiguration?.(e=>{
      if(e.affectsConfiguration('workbench.colorTheme')) return syncTheme()
    }),
    api.extensions?.onDidChange(syncTheme),
    panel.onDidDispose(()=>{
      disposed=true
      for(const sub of subscriptions) sub?.dispose?.()
    })
  ]
  return req=>{
    if(req?.type==='ready' && api.extensions) void syncTheme()
    if(req?.type==='export') return save()
  }
}

module.exports={attachComposer}
