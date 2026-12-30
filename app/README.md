# 频道界面

运行 `ekko --chat` 或 VS Code 命令 **Ekko: Open Live Chat** 打开 `live.js` 渲染的 Webview。`media/live.js` 接收工作区的成员和消息，处理输入框内的 Enter 换行和 Ctrl + Enter 发送。使用 `@` 选择收件人，无点名时广播。`media/mentions.js` 由 Webview 和扩展共用，发送前会核对收件人。`media/highlight.js` 为草稿和消息提供 Markdown 和代码高亮。界面脚本与 `chat.css`、`live.css` 随 npm 包分发，无需单独安装界面依赖。

`view.js` 和原有测试保留 [v2.1.0 的 Webview](https://github.com/yogsoth-ai/ekko/tree/v2.1.0/extension) 作为设计参考。旧频道、内嵌终端和原来的快捷键不会加载到实时频道。验收方法见[项目频道](../context/2026-12-30-live-chat.md)。

在仓库根目录单独运行界面测试。浏览器测试使用本机 Edge，也可以通过 `EKKO_BROWSER` 指定 Chromium 可执行文件。

```powershell
npm.cmd ci --prefix app --ignore-scripts
npm.cmd test --prefix app
npm.cmd run test:browser --prefix app
```
