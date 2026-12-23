'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {launch, executable, icons, clients} = require('../launch')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
test('select the real CLI, never a user-provided shell, and pass the initial prompt as data', () => {
  for (const [cli,flag] of Object.entries({codex:'--dangerously-bypass-approvals-and-sandbox',claude:'--dangerously-skip-permissions',gemini:'--yolo'})) {
    const prompt = 'hello \n/exit & whoami "$env:Path"'
    const {args,effort} = launch({cli,model:'custom-v1',prompt})
    assert.equal(args[0],flag)
    assert.equal(args.filter(arg=>arg===flag).length,1)
    assert(args.includes('custom-v1'))
    assert(args.at(-1).endsWith(prompt))
    assert(args.at(-1).includes('ekko-chat'))
    assert.equal(effort,cli==='gemini'?'auto':'high')
    if (cli==='gemini') assert.equal(args.at(-2),'-i')
    if (cli==='codex') assert(args.includes('model_reasoning_effort="high"'))
  }
  assert.throws(()=>launch({cli:'powershell'}))
  assert.throws(()=>launch({cli:'codex',model:'--foo'}))
  assert.deepEqual(clients,['codex','claude','gemini'])
  assert(icons.includes('terminal') && icons.includes('beaker') && icons.length>200)
})

test('discovery picks an absolute executable, never the project or a .cmd wrapper', t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ekko-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  fs.writeFileSync(path.join(dir,'codex.cmd'),'bad')
  assert.throws(()=>executable('codex',dir))
  fs.writeFileSync(path.join(dir,'codex.exe'),'')
  assert.deepEqual(executable('codex',dir),{file:path.join(dir,'codex.exe'),prefix:[]})
  const script = path.join(dir,'node_modules','@google','gemini-cli','bundle','gemini.js')
  fs.mkdirSync(path.dirname(script),{recursive:true})
  fs.writeFileSync(script,'')
  fs.writeFileSync(path.join(dir,'node.exe'),'')
  assert.deepEqual(executable('gemini',dir),{file:path.join(dir,'node.exe'),prefix:[script]})
})
