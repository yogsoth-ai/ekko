# Ekko

用名字启动 Codex、Claude Code 或 Pi，直接发消息并收到回复。

## 安装

需要 Windows、Node.js 22+ 和已登录的对应 CLI。在这个仓库的根目录运行一次。

```powershell
npm run setup
```

这会把本地包 `@yogsoth-ai/ekko` 安装到 npm 全局目录，并为 Windows PowerShell 配置 Ekko 自己的入口。安装的是独立副本，更新后重新运行同一命令即可。卸载用 `npm uninstall -g @yogsoth-ai/ekko`。

## 用法

打开任意 PowerShell 窗口。

```powershell
ekko --start Atlas
ekko --send '你好，请用一句话介绍自己。' --to Atlas
ekko --close Atlas
```

默认启动 Codex。只有启动时需要选 Agent。

```powershell
ekko --start Nova --agent claude
ekko --start Reed --agent pi
ekko --send '用一句话解释事件循环。' --to Nova Reed
ekko --close Nova
ekko --close Reed
```

- 同一 Windows 用户的会话名区分大小写，跨终端和目录可用。名字包含空格时加引号。不同 Agent 也不能重名。
- `--send` 等待回复。指定多个名字时，每位收到同一条消息，回复标有名字。重名只发一次。任一目标失败时退出码为非零，其他回复仍会显示。
- 会话在启动目录后台运行。每个会话按顺序处理消息，直到 `--close`。关闭会取消排队的请求并丢弃上下文。普通终端里独立打开的 CLI 不会自动接入。
- 三端分别使用 Codex App Server、Claude Code Stream JSON 和 Pi RPC。Codex 使用只读沙箱，Claude 和 Pi 禁用工具。消息不经过模拟按键，也不需要 VS Code。

## 验证

在源码目录运行 `npm test`，用本地回显程序验证命令参数、重名、收发和关闭，不调用模型。

安装后运行 `npm run check:live`。它会启动三个临时会话，验证每个会话独立记住自己的口令，最后关闭会话。共调用模型六次，会消耗模型额度。
