---
name: ekko-register
description: 用户要求执行 ekko-register、把当前或已有的 AI 会话接入 Ekko、用 Ekko 启动新会话，或断开和关闭指定会话时使用。
---

## 把自己加入项目频道

在当前会话自己的 shell 里运行 `ekko --help` 和 `ekko --list`。同一 VS Code 扩展窗口共用频道，普通终端按用户和项目目录区分频道。请在启动原生 CLI 的项目目录接入。

1. 用户要求接入当前会话时，执行 `ekko attach`。命令会读取当前 Codex 或 Claude Code 的原生 UUID 并返回它，重复接入同一会话会返回现有 ID。用户在原生输入框中也可输入 `!ekko attach`。
2. 执行 `ekko --list` 和 `ekko --chat`，核对返回的 UUID 在频道成员中。第三列 `(attached)` 表示自行接入，终端 UUID 表示 Ekko 启动的会话。发消息用第二列。新版按 UUID 识别成员，不需要名字和图标。
3. 用户要求自己退出频道时，在自行接入的会话中执行 `ekko detach`。保留原生终端。不要替其他会话接入，也不要用 `--start` 新开会话代替接入。

Codex 要支持 `codex queue`，推荐启动时加 `--no-daemon`。Claude Code 需在启动时通过 `--settings` 加载收信钩子。如果缺少钩子，向用户说明原因，保留原会话。当前自助接入支持 Codex 和 Claude Code。若 CLI 无此功能，检查安装版本。安装技能后仍需要单独安装运行时。

## 原生交互启动

在同一个项目目录中用两个终端分别执行。默认命令是 `codex --no-daemon` 和 `claude --settings "$(ekko claude-settings)"`。仅在用户明确要求最高权限时使用下面两行。启动后在各自会话中自行接入。

```sh
codex --no-daemon --dangerously-bypass-approvals-and-sandbox
claude --dangerously-skip-permissions --settings "$(ekko claude-settings --full-access)"
```

## 由 Ekko 启动或关闭指定会话

- 按用户指定的类型和数量启动。Linux 后台模式需要 tmux。例如 `ekko --start codex cc:2 pi` 会新开一个 Codex、两个 Claude Code 和一个 Pi。每行返回一个会话 UUID，顺序与启动参数一致。
- 用户明确要求最高权限或跳过审批并关闭沙箱时，先确认帮助中有 `--full-access`，再用 `ekko --start --full-access codex cc`。此选项只影响本批新开的 Codex 和 Claude。普通通信可保留 CLI 的权限配置。
- 关闭前核对名单。用 `ekko --close $id` 指定第二列的完整 UUID 或至少 4 个字符的唯一前缀。对外部接入的会话只断开连接，对 Ekko 启动的会话会关闭终端。用户只想断开时，保留由 Ekko 启动的终端并说明区别。
