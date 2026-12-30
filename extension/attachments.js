'use strict'

const {randomUUID}=require('node:crypto')
const {fileURLToPath}=require('node:url')
const path=require('node:path')
const fs=require('node:fs')
const {execFile}=require('node:child_process')
const {promisify}=require('node:util')
const {isWindows,pathApi,clipboardMode}=require('./platform')

function fileText(files, opts={}) {
  const p=pathApi(opts.platform)
  return files.map(file=>{
    if(typeof file!=='string' || !p.isAbsolute(file) || /["\x00-\x1f\x7f-\x9f]/.test(file)) throw Error('文件路径无效')
    return '"'+file+'"'
  }).join(' ')
}
function dropPaths(list, opts={}) {
  if(!Array.isArray(list) || !list.length) throw Error('未收到文件路径')
  const windows=isWindows(opts.platform)
  const files=list.map(s=>/^file:/i.test(s)?fileURLToPath(s,{windows}):s)
  fileText(files,opts)
  return files
}
const maxBytes=16*1024*1024
function decodeImage(b64) {
  if(typeof b64!=='string' || b64.length>Math.ceil(maxBytes/3)*4) throw Error('请粘贴不超过 16 MiB 的图片')
  const data=Buffer.from(b64,'base64')
  if(data.length>maxBytes || data.length<33 || data.toString('hex',0,8)!=='89504e470d0a1a0a' ||
    data.toString('ascii',12,16)!=='IHDR' || data.toString('ascii',data.length-8,data.length-4)!=='IEND')
    throw Error('剪贴板中没有可用的 PNG 图片')
  return data
}
function storeImage(root,b64) {
  const data=decodeImage(b64)
  const folder=path.join(root,'channel','attachments')
  fs.mkdirSync(folder,{recursive:true})
  if(fs.realpathSync(folder)!==path.join(fs.realpathSync(root),'channel','attachments')) throw Error('附件目录不能是链接')
  const ignore=path.join(folder,'.gitignore')
  if(!fs.existsSync(ignore)) fs.writeFileSync(ignore,'*\n',{flag:'wx'})
  const filename=path.join(folder,randomUUID()+'.png')
  fs.writeFileSync(filename,data,{flag:'wx'})
  return filename
}

async function clipboard(root, opts={}) {
  if(clipboardMode(opts)!=='windows-powershell') {
    throw Error('远端或非 Windows 环境不支持服务端读剪贴板，请直接粘贴 PNG 图片')
  }
  const program=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const script=[
    '$ErrorActionPreference="Stop"',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$data=[Windows.Forms.Clipboard]::GetDataObject()',
    'if ($null -eq $data) { exit 0 }',
    '$png=$data.GetData("PNG",$false)',
    'if ($png -is [IO.MemoryStream]) {',
    '  if ($png.Length -gt 16MB) { exit 2 }',
    // WinForms may include the allocation's trailing zero padding after IEND.
    '  $bytes=$png.ToArray()',
    '  $n=$bytes.Length',
    '  while ($n -gt 0 -and $bytes[$n-1] -eq 0) { $n-- }',
    '  [Console]::Write([Convert]::ToBase64String($bytes,0,$n))',
    '  exit 0',
    '}',
    opts.pngOnly?'exit 0':'$image=$data.GetData([Windows.Forms.DataFormats]::Bitmap)',
    'if ($null -eq $image) { exit 0 }',
    '$stream=New-Object System.IO.MemoryStream',
    '$image.Save($stream,[Drawing.Imaging.ImageFormat]::Png)',
    '[Console]::Write([Convert]::ToBase64String($stream.ToArray()))'
  ].join('\n')
  const {stdout}=await promisify(execFile)(program,['-NoProfile','-NonInteractive','-STA','-Command',script],
    {maxBuffer:24*1024*1024,timeout:10000,windowsHide:true}).catch(error=>{
      if(error.code===2) throw Error('请粘贴不超过 16 MiB 的图片')
      throw error
    })
  if(opts.pngOnly && !stdout) return null
  if(opts.checkOnly) return !!decodeImage(stdout)
  return storeImage(root,stdout)
}
module.exports={fileText,dropPaths,storeImage,clipboard}
