---
name: ekko-register
description: 用户要求执行 ekko-register、把当前或已有的 AI 会话接入 Ekko、用 Ekko 启动新会话，或断开和关闭指定会话时使用。
---

先运行 `ekko --help` 和 `ekko --list`。在 VS Code 中使用目标窗口的新集成终端，每个窗口的名单独立。Linux 也支持普通 shell 和 SSH，无需窗口。没有 `EKKO_WORKSPACE_ID` 时，在同一用户、同一项目目录运行所有命令，首次 `--start` 会自动启动后台服务。新版 Ekko 使用原生会话 UUID，已取消 `--name` 和 `--icon`。

Linux 可用 `command -v ekko` 和 `command -v tmux` 检查无窗口模式的依赖。只有技能文件时还需安装运行时。在 Ekko 源码目录执行 `npm run setup`，确认 `~/.local/bin` 已加入 PATH。

## 注册已有会话

1. 将目标的**完整原生 UUID** 赋给 `$id`。在 Linux Bash 中依次查看 Codex 的 `$CODEX_THREAD_ID`、Claude Code 的 `$CLAUDE_CODE_SESSION_ID` 或 Pi 的 `$PI_SESSION_ID`。在 PowerShell 中，Codex 可用 `$id = $env:CODEX_THREAD_ID`，也可查 `/status`。Claude Code 和 Pi 分别查看 `$env:CLAUDE_CODE_SESSION_ID` 和 `$env:PI_SESSION_ID`。取不到时请用户提供完整 ID。
2. 对照名单第二列 `SESSION UUID`。已在名单中就报告其状态。未列出且帮助中有 `--attach` 时，运行 `ekko --attach $id`。命令和会话的工作目录都须位于当前窗口的工作区内。同一会话只能接入一个窗口。
3. 接入后再运行 `ekko --list` 核对 ID 和第三列。终端 UUID 表示由 Ekko 启动，`(attached)` 表示已接入外部会话。`(attached, send only)` 表示只能主动发起并收到该次答复，不能接收别人主动发来的消息。

已有 Codex 需保持运行并支持 `codex queue` 才能收信。普通 Claude Code 只能发起请求，若要双向通信，可按用户要求用 `ekko --start cc` 新开会话。普通 Pi 需有会话文件，并在自身工具中执行 `ekko --attach $env:PI_SESSION_ID`。加载 Ekko 扩展后可再次接入以启用收信。

如果帮助中没有 `--attach`，说明该版本不能接入已有会话，保留原会话。不要用新会话代替注册。若 VS Code 提示工作区不可用，在启用了 Ekko Terminals 的目标窗口新建集成终端。Windows 用 `(Get-Command ekko).Source`，Linux 用 `command -v ekko` 检查命令来源。

## 启动和关闭

- 按用户指定的类型和数量启动。例如 `ekko --start codex cc:2 pi` 会新开一个 Codex、两个 Claude Code 和一个 Pi。每行返回一个会话 UUID，顺序与启动参数一致。
- 用户明确要求最高权限或跳过审批并关闭沙箱时，先确认帮助中有 `--full-access`，再用 `ekko --start --full-access codex cc`。此选项只影响本批新开的 Codex 和 Claude。普通通信可保留 CLI 的权限配置。
- 关闭前核对名单。用 `ekko --close $id` 指定第二列的完整 UUID 或至少 4 个字符的唯一前缀。对外部接入的会话只断开连接，对 Ekko 启动的会话会关闭终端。用户只想断开时，保留由 Ekko 启动的终端并说明区别。
