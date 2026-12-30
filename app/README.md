# 频道界面

VS Code 命令 **Ekko: Open Live Chat** 打开 `live.js` 渲染的只读 Webview。`media/live.js` 接收当前工作区的成员和消息，沿用 `media/chat.css` 的布局与主题，`media/live.css` 调整头像和 @ 样式。这四个文件随 npm 包分发，无需单独安装界面依赖。

`view.js` 和原有测试保留 [v2.1.0 的 Webview](https://github.com/yogsoth-ai/ekko/tree/v2.1.0/extension) 作为设计参考。旧频道、内嵌终端、输入框和快捷键都不会加载到实时频道。验收方法见[项目频道](../context/2026-12-30-live-chat.md)。

在仓库根目录单独运行界面测试。浏览器测试使用本机 Edge，也可以通过 `EKKO_BROWSER` 指定 Chromium 可执行文件。

```powershell
npm.cmd ci --prefix app --ignore-scripts
npm.cmd test --prefix app
npm.cmd run test:browser --prefix app
```
