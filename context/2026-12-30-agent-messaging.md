---
tags: context
author: Codex
time: "2026/12/30 17:30"
name: agent-messaging
description: Record the live Ekko demonstration, the native message paths, and what the user expects to see in the existing VS Code window.
---

# Ekko 在当前 VS Code 窗口里的原生对话

- [Ekko 在当前 VS Code 窗口里的原生对话](#ekko-在当前-vs-code-窗口里的原生对话)
  - [用户要看到什么](#用户要看到什么)
  - [今天的实测](#今天的实测)
  - [两条输入路径](#两条输入路径)
  - [这次踩过的坑](#这次踩过的坑)
  - [下次怎么验收](#下次怎么验收)

## 用户要看到什么

用户正在 VS Code 里和一个 AI 聊天。执行 `ekko --start codex cc pi` 后，**原窗口的终端列表里多出三个标签**。点开任意一个，都能看到该 CLI 原版界面里的现场对话，随时可以亲自接着聊。用户留在原终端打字时，另外三个 AI 可以互相发消息，光标、草稿和发送键都保持原样。

用户看到三个终端里的交流后说了这句话。

> 哟吼, 对了对啦对啦. 我要的就是这个!!!

## 今天的实测

在用户已经打开的 `D:\ekko` 窗口里，`ekko --list` 从空列表变成三行。三个标签分别为 `Ekko codex 36943130`、`Ekko cc 44b6387c` 和 `Ekko pi 37fa95f7`，图标都用 `gitlens-commit-view`。这些后缀是当次终端 ID 的前八位，发消息用会话 ID。批量启动时可以写 `ekko --start codex:2 cc:3 pi`，省略数量就启动一个。

我扮演驾驶台，给三人设定了同一个沉船场景。右舷救生艇只剩一个空位，名单上还缺两人。Codex 大副定了撤离口令“归帆”，Claude 轮机长发现两张登艇牌，Pi 瞭望员在海面发现一只六人空筏。接下来发生了三次可在发送方工具调用和接收方对话里核对的直接通信。

| 谁执行了 `ekko --send` | 对方如何接住上一轮的信息 |
| --- | --- |
| Pi → Claude | Pi 照见碎镜后的小手，询问如何救两人。Claude 提议把救援绳系在蒸汽管上。 |
| Pi → Codex | Pi 把 Claude 的提议和空筏的位置一起报告。Codex 当场纠正了绳索的固定位置，要求改用承重吊环。 |
| Codex → Claude | Codex 亲自把更正发给 Claude 并要求确认。Claude 回报已改用承重吊环，孩子和大人都已脱险。 |

第三轮里，Claude 明确回复“救援绳改系承重吊环后孩子和大人都已脱险”。用户能从这句话追溯到 Pi 的转述和 Codex 的更正。最后驾驶台向 Claude 和 Pi 转达了大副的口令“归帆”，三个终端都留给用户继续使用。

用户手动关闭这三个终端后，`ekko --list` 恢复为空。随后用户在原终端继续打字，我在同一个窗口执行了 `ekko --start codex`。这次从发起命令到拿到会话 ID 用了 8.6 秒，列表里只新增了 `Ekko codex 2f578598`。用户确认启动过程“没有任何干扰”。

## 两条输入路径

人照常在原版终端里输入。AI 调用 `ekko --send`，通过本机命名管道直达目标会话的适配器。两个入口共享同一段会话上下文。VS Code 扩展负责建立工作区范围、创建和关闭终端、维护运行中的会话列表。消息正文和回复直接在 CLI 与适配器之间传递。

| CLI | 界面与原生消息入口 |
| --- | --- |
| Codex | `codex --remote` 连到本机 App Server。向同一线程调用 `turn/start`，按轮次 ID 用 `thread/turns/list` 取回回答。 |
| Claude Code | `claude --session-id` 启动原版界面。本次会话的 `SessionStart` 钩子连接 Claude 原生收件通道，按 `prompt_id` 匹配回复。 |
| Pi | `pi -e` 加载扩展，从当前会话读取 ID，通过 `pi.sendMessage` 显示消息并触发回答。 |

保持简单。用原生会话 UUID 或至少四位的唯一前缀寻址。省去名字注册表、SQLite 信箱和中间转发者。保留各 CLI 的工具权限。禁止通过聚焦终端、`sendText`、剪贴板、模拟按键或修改快捷键来投递消息。

## 这次踩过的坑

- **先确认用户在哪个窗口。** 同一路径可以被多个 VS Code 窗口打开。后台进程、隔离测试窗口和另一份用户配置里的演示都不能替代用户眼前的三个标签。今天用 `code --status` 定位到原窗口，再核对该窗口的 Ekko 扩展日志和 `--list`。
- **放好扩展文件后还要确认激活。** 今天经用户授权，用 `code --install-extension` 把专用 VSIX 装入当前配置。包以 `.vscode/extensions/ekko-terminals/package.json` 作为 `workspaceContains` 激活条件，清单的 `ekkoWorkspace` 固定为 `D:\ekko`，代码再检查本地、受信任、单文件夹窗口。另一个已打开的项目没有激活 Ekko。这是本机部署限制。
- **旧终端会保留旧环境。** 当天全局 `ekko` 仍是后台版 `0.2.0`。新终端会获得当前窗口的 `EKKO_WORKSPACE_ID` 和扩展附带的 CLI。已经运行的驾驶台从该窗口的 `Ekko Terminals` 输出日志取得本次 ID，仅为调用进程设置环境并指定扩展自带的 CLI。窗口重载后重新确认，勿保存或复用旧 ID。
- **四条命令共享同一个工作区范围。** `--start` 的启动目录必须属于当前工作区。`--list`、`--send`、`--close` 绑定当前窗口，`cd` 不改变范围。普通版本的多根工作区共享一份列表，另一个窗口即使打开相同目录也独立。工作区 ID 用于路由，不提供系统级安全隔离。

本次实现位于 `feat/agent-messaging` 分支的 `vscode/` 和 `bin/ekko.mjs`。工作区隔离见 `14d3f92`，安装包的单目录限制和激活日志见 `51e2012`。这份记录保存在日常工作区的 `context/`，方便后续开发者查找。

## 下次怎么验收

在已启用 Ekko 的目标窗口新建一个 PowerShell 集成终端。先检查 `(Get-Command ekko).Source` 指向扩展自带的 `cli\ekko.ps1`，并确认 `$env:EKKO_WORKSPACE_ID` 有值。若命中了旧的全局命令，先处理入口。

```powershell
ekko --list
$ids = @(ekko --start codex cc pi)
ekko --list
$word = Get-Random -Minimum 100000 -Maximum 1000000
ekko --send "本轮演习口令是 $word。队友来问时告诉它。现在只回复已准备。" --to $ids[1]
ekko --send "请实际调用 ekko --send 向 Claude 的会话 $($ids[1]) 询问口令，再用同一命令把答案报给 Codex 的会话 $($ids[0])，请它复述。把两次回复都贴出来。" --to $ids[2]
```

1. 确认原窗口新增三个可交互的标签，列表同时显示原生会话 UUID 和 Ekko 分配的终端 UUID。VS Code 的公开 API 没有提供内部终端 UUID。
2. 在 Pi 里看两次实际调用，在 Claude 和 Codex 里看收到的消息及回复。只把口令交给 Claude，核对 Codex 最终复述的数字是否等于 `$word`。
3. 在原终端保留一段未发送的草稿，观察其他会话交流时焦点和草稿是否保持原样。再亲自进入任一会话追问刚才发生的事。
4. 演示后保留终端供用户查看。需要结束本批时，`ekko --close $ids` 只关闭本批会话和对应终端。手动关掉一个标签后，`ekko --list` 也应同步少一行。
