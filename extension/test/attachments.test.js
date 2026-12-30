'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const os=require('node:os')
const fs=require('node:fs')
const {fileText,storeImage,dropPaths,clipboard}=require('../attachments')

test('multiple file and folder paths survive spaces, Chinese and URI encoding',()=>{
  assert.deepEqual(dropPaths(['file:///D:/a%20b','file:///D:/%E6%A0%B7%E6%9C%AC/data.txt']),['D:\\a b','D:\\样本\\data.txt'])
  assert.equal(fileText(['D:\\a b','D:\\样本\\data.txt']),'"D:\\a b" "D:\\样本\\data.txt"')
  assert.throws(()=>dropPaths(['https://example.com/x']))
  assert.throws(()=>fileText(['D:\\ok\r/exit']))
  assert.throws(()=>dropPaths(['file:///D:/a%0A%1b']))
})
test('pasted images get unique local files outside history, invalid data is rejected',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ekko-test-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  fs.mkdirSync(path.join(root,'channel'))
  const img='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR7kAAAAASUVORK5CYII='
  const a=storeImage(root,img)
  assert.equal(fs.readFileSync(a).toString('base64'),img)
  assert.notEqual(a,storeImage(root,img))
  assert.throws(()=>storeImage(root,'not-a-png'))
  assert(fs.readFileSync(path.join(root,'channel','attachments','.gitignore'),'utf8').includes('*'))
})

test('POSIX remote paths and non-Windows clipboard guard work cleanly', async () => {
  assert.deepEqual(
    dropPaths(['file:///home/wuyu/data/run%201.py', '/media/lenovo/sdb3/wuyu/测试.txt'], { platform: 'linux' }),
    ['/home/wuyu/data/run 1.py', '/media/lenovo/sdb3/wuyu/测试.txt']
  )
  assert.equal(
    fileText(['/home/wuyu/data/run 1.py'], { platform: 'linux' }),
    '"/home/wuyu/data/run 1.py"'
  )
  assert.throws(() => fileText(['relative/path.txt'], { platform: 'linux' }))
  await assert.rejects(() => clipboard('/tmp/proj', { platform: 'linux' }), /不支持服务端读剪贴板/)
  await assert.rejects(() => clipboard('D:\\proj', { platform: 'win32', remoteName: 'ssh-remote' }), /不支持服务端读剪贴板/)
})
