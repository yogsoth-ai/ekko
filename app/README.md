# 频道界面

这里保留 [v2.1.0 的 Webview](https://github.com/yogsoth-ai/ekko/tree/v2.1.0/extension) 和界面测试，供下一轮重构复用。入口是 `view.js`，样式和浏览器脚本在 `media/`。这里没有 VS Code 扩展入口，根目录的 npm 包也不包含此目录。

现有界面和浏览器测试仍使用旧版频道消息格式。成员名、Gemini 选项、权限提示和内嵌终端属于旧界面。当前后端用原生会话 UUID 管理 Codex、Claude Code 和 Pi，保留各自的权限设置。后续接入时以[原生对话验收记录](../context/2026-12-30-agent-messaging.md)为准。

在仓库根目录单独运行界面测试。浏览器测试使用本机 Edge，也可以通过 `EKKO_BROWSER` 指定 Chromium 可执行文件。

```powershell
npm.cmd ci --prefix app --ignore-scripts
npm.cmd test --prefix app
npm.cmd run test:browser --prefix app
```
