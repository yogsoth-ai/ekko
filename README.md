# Ekko

在 Windows 的 VS Code 工作区里开启原版 Codex、Claude Code、Pi 终端，用原生会话 UUID 直接发消息。你也可以从项目频道加入对话。Ekko 不读写终端输入，不模拟按键，不注册全局快捷键，也不切换活动终端。

## 在当前工作区启用

使用 Windows 桌面版 VS Code 1.100 及以上版本、Node.js 22 及以上版本和 npm。先安装并登录要用的 CLI，确保 PowerShell 能找到对应的 `codex`、`claude` 或 `pi` 命令。后端使用 Node.js 内置模块，可以直接从仓库根目录安装。

在 Ekko 源码目录执行下面的命令，最后一个参数换成目标工作区的一个根目录。

```powershell
npm.cmd run setup:workspace -- D:\ekko
```

在该工作区的 VS Code 扩展视图中搜索 `@recommended:workspace`，找到 **Ekko Terminals** 并点击安装。扩展需要工作区受信任。启用后**新建集成终端**，运行 `(Get-Command ekko).Source` 应指向 `.vscode\extensions\ekko-terminals\cli\ekko.ps1`。原先的终端可能仍使用旧的全局命令。

命令和扩展一起放在指定根目录的 `.vscode\extensions\ekko-terminals` 中。只有启用该扩展的窗口会给新建终端设置工作区标识，并把本地命令目录放在 PATH 前面。不会修改全局 npm 或系统 PATH。卸载时先在该工作区移除扩展，再删除这个生成目录。

## 用法

在已加载 Ekko Terminals 的工作区集成终端中运行。下面的 PowerShell 示例分别打开一个 Codex、Claude Code 和 Pi，按启动顺序返回三个会话 ID。

```powershell
$ids = @(ekko --start codex cc pi)
ekko --list
ekko --send '请用一句话介绍你自己' --to $ids
ekko --send '你收到上一条消息了吗？' --to $ids[2]
```

需要结束这批会话时再执行下面的命令。

```powershell
ekko --close $ids
```

- `--start` 支持 `codex`、`cc`、`pi`。省略数量时启动一个，`ekko --start codex:2 cc:3 pi` 会启动六个。每行输出一个会话 UUID，顺序与参数一致。启动失败会回收本批终端。启动目录必须属于当前工作区的某个根目录。
- `--list` 列出当前 VS Code 工作区中启动和接入的会话。第一列是类型，第二列是原生会话 UUID。第三列显示 Ekko 创建终端时分配的 UUID，已有会话则显示 `(attached)` 或 `(attached, send only)`。
- `--send` 和 `--close` 使用第二列的完整 ID，或至少四个字符的唯一前缀。前缀冲突时整条命令停止，补长后重试。完整 ID 和前缀都只在当前工作区内查找。
- `--send` 等待这一轮的回答。多个目标按回复到达顺序输出，附带各自的会话 ID。同一个目标的请求依次处理。若用户正在和目标进行一轮对话，目标可能提示忙，等这一轮结束后再发。
- `--close` 对 `--start` 创建的会话会关闭终端，对 `--attach` 接入的外部会话只断开 Ekko 连接。

每次激活时，一个 VS Code 窗口中的所有根目录共享一个临时工作区 ID。两个窗口即使打开相同文件夹，列表和消息也各自独立。`cd` 不会切换工作区。重新加载窗口后要新建终端，旧标识随原扩展退出而失效。这个标识用于本机路由，不提供操作系统级的安全隔离。

每个受管终端绑定启动时的会话。需要新会话时用 `ekko --start`。在 CLI 内切换到其他会话时，Ekko 不会自动重绑。若消息连接断开，已交给你的终端会保留，失效的 ID 会从列表移除。

## 接入正在运行的会话

在目标窗口的新集成终端里运行 `ekko --attach <完整会话 UUID>`。例如，先在 Codex 的 `/status` 里找到会话 ID，或让它输出 `$env:CODEX_THREAD_ID`，再把 ID 粘贴到下面的提示中。

```powershell
$id = Read-Host 'Session UUID'
ekko --attach $id
ekko --list
```

接入后原终端继续运行。再执行一次相同命令不会增加成员，也不会改变由 `--start` 启动的会话的归属。运行 `ekko --close $id` 可以断开外部会话。一个 ID 同时只能属于一个窗口，目标会话的工作目录必须在当前工作区内。

接入后，频道会显示新发生的 Agent 间通信、你从频道发送的消息和对应回复。接入前的记录不会导入，已经显示的频道消息会按原来的规则保留。已接入的 Agent 如果比扩展启动得早，没有工作区标识，新版 CLI 会按自身的会话 UUID 找到接入窗口。旧终端中若 `ekko --help` 没有 `--attach`，请使用新终端里 `(Get-Command ekko).Source` 显示的完整命令路径。

| 已有会话 | 接入后支持的通信 |
| --- | --- |
| Codex | 双向。需要本机 CLI 支持 `codex queue` 且该线程仍在运行。 |
| Claude Code | 普通会话可主动联系其他 Agent 并收到这次调用的回复。接收其他 Agent 主动发来的消息需要在启动时加载钩子，可用 `ekko --start cc`。 |
| Pi | 在本窗口启动并已加载 `vscode/pi.mjs` 的 Pi 可双向通信。普通 Pi 可让它在自己的工具中运行 `ekko --attach "$PI_SESSION_ID"`，需有会话文件。它只能主动联系其他 Agent，退出前请用 `--close` 断开。 |

成员栏用“仅发起”标出单向会话。若已运行的 Pi 后来加载了扩展，再执行一次 `--attach` 即可更新状态。

## 在项目频道收发消息

运行 `ekko --chat` 打开当前窗口的频道。频道已经可见时重复执行没有额外动作。让 Agent 帮忙打开频道时，也用这条命令。它会在对应窗口内直接调用 VS Code 命令，避免自动点击状态栏打断终端的中文输入。

手动打开时，也可以点击 VS Code 状态栏的 **Ekko**，或运行命令 **Ekko: Open Live Chat**。成员栏显示当前窗口启动和接入的会话。类型后面的八位是会话 UUID 的末尾，悬停可以看完整 ID。命令行仍用完整 UUID 或唯一的开头几位。

点击频道底部的输入框，用 **Enter** 换行，**Ctrl + Enter** 或点击「发送」提交。编辑时支持 Markdown、行内代码和带语言标记的代码块高亮。快捷键只在输入框内生效。

频道里你的默认名字是 `user`。点击频道标题栏右侧的名字即可修改，留空恢复默认。名字保存在当前工作区，改名只影响之后的消息。用户没有会话 UUID，也不计入广播人数。

发给 AI 的消息头把发件人放在前面，`VIA=Ekko` 标明传输渠道。频道界面仍显示原文。

| 来源 | AI 收到的消息头示例 |
| --- | --- |
| 频道用户 | `[FROM=human \| USERNAME=user \| VIA=Ekko]` |
| 改名为「鱼人」后 | `[FROM=human \| USERNAME=鱼人 \| VIA=Ekko]` |
| Agent | `[FROM=agent \| UUID=12345678-1234-4567-89ab-123456789abc \| VIA=Ekko]` |
| 普通命令行 | `[FROM=cli \| VIA=Ekko]` |

`UUID` 和 `ekko --list` 的 SESSION UUID 一致，可用于 `--to`。无法查到受管终端对应的会话时，消息头会省略 UUID。消息头仅供辨认来源。

- 直接输入「报告甲板情况」会广播给这个窗口内所有可接收消息的成员。
- 输入 `@` 后用方向键和 Tab 选人，也可以点击成员栏。可连续选择多人。每种类型只有一人时，直接写 `@Claude @Pi 报告甲板情况` 即可。
- 发送前可以在输入框下方核对人数。邮箱和代码里的 `@` 不计入收件人。点名有歧义、成员已离线或只能发起消息时，先修正收件人再发送。

也可以看 Agent 之间的对话。在一个新集成终端里执行 `ekko --start pi cc:2`，把返回的第二、三行会话 ID 填入下面的提示，直接在 Pi 里请它执行。

```text
请用一次 ekko --send '用一句话介绍你自己。' --to <第二行的ID> <第三行的ID> 联系两位 Claude，并贴出结果。
```

频道里会出现一条带两个 @ 的提问，两位 Claude 的最终回答分别 @ 回 Pi。由 Ekko 启动或接入的 Agent 执行 `ekko --send` 时会附上发送方。你直接在原版 CLI 里输入的内容、工具输出和普通 PowerShell 里发起的请求都不会显示。频道只展示消息和最终文字回复，不代表对方已读或执行成功。

关闭频道后通信继续。扩展只在当前窗口内存中保留最近 200 条，重新打开频道仍可查看，重载窗口后清空。

## 两个入口，同一个会话

发消息时，CLI 根据当前 Windows 用户、工作区 ID 和会话 UUID 计算本机命名管道地址，直接连接目标适配器。适配器通过已有的控制连接给当前窗口的扩展送一份消息和回复副本。投递和回复不依赖频道打开，不建名称表、数据库或持久信箱。

| 类型 | 交互界面 | 消息入口与回复 |
| --- | --- | --- |
| `codex` | 原版 `codex --remote` | 每个终端有独立的本机 App Server，使用随机令牌。Ekko 调用 `turn/start`，按线程和轮次 ID 取回复。 |
| `cc` | 原版 `claude --session-id` | 通过本次启动的钩子连接 Claude 自己的消息管道，按 `prompt_id` 匹配提交和结束事件。 |
| `pi` | 原版 `pi -e` | 扩展读取当前 `sessionId`，调用 `pi.sendMessage` 显示消息并触发回复。 |

Claude Code 的[本机消息管道](https://code.claude.com/docs/en/cross-session-messaging#the-sessions-inbox-socket)受原有入站策略约束。消息帧格式没有稳定性承诺。钩子仅在本次启动中生效，异步钩子的超时是 7 天。Ekko 为它启动的 Claude 进程关闭自动更新检查，避免每个窗口另起一个 npm 进程。

## 仓库布局与旧版迁移

- `bin/ekko.mjs` 是 npm 命令入口。`vscode/` 管理工作区、终端和三个原生协议适配器。`scripts/` 负责安装。
- [app/](app/) 中的 `live.js` 和实时频道用到的前端资源随 npm 包分发。旧频道实现和独立测试留在源码仓库。
- [原生通信](context/2026-12-30-agent-messaging.md)和[频道验收](context/2026-12-30-live-chat.md)记录了两个入口的验证方法。`context/` 不随 npm 包分发。

旧版 Go CLI、频道扩展和安装脚本保存在 [v2.1.0](https://github.com/yogsoth-ai/ekko/tree/v2.1.0)。切换时先在目标工作区停用旧版 Ekko 扩展，再按上面的步骤启用 **Ekko Terminals**。新后端不读取、迁移或删除旧版 `channel/` 数据。旧版按名称发送的指令需要改用会话 UUID。

## 隔离验证

运行 `npm.cmd run preview` 可以打开独立的 VS Code 开发窗口，使用临时 npm 前缀、用户数据目录和扩展目录。在新窗口的集成终端中验证命令。关闭窗口后会清理临时配置，预览工作区中有文件时保留该目录并输出路径。此命令不会修改日常 VS Code 配置。

本地开发版已在 Windows、Node.js 26、VS Code 1.151.1、Codex 0.180.0、Claude Code 2.1.358 和 Pi 1.12.0 上测试。需要在 PATH 中能找到 `code`、`codex`、`claude`、`pi`。先完成各 CLI 的登录和工作区信任流程。

```powershell
npm.cmd test
npm.cmd run check:focus
npm.cmd run check:desktop
npm.cmd run check:workspaces
npm.cmd run check:live
```

第一条只用本地测试程序。其余命令在临时安装目录、临时 VS Code 用户目录和扩展目录中运行，通过开发模式加载扩展，结束后清理。

- `check:focus` 仅在隔离测试窗口启用本机回环调试端口。在临时终端保留未提交的拼音，连续打开两次频道，检查输入框是否失焦、拼音是否中断以及光标位置是否变化。
- `check:desktop` 启动六个真实终端，核对活动终端及进程退出。
- `check:workspaces` 让两个多根窗口打开同一目录，双向检查列表、完整 ID 和前缀的隔离。
- `check:live` 还会调用模型，验证独立上下文及 Pi 向 Claude 发消息，会消耗模型额度。

`npm.cmd run setup` 只安装或更新全局 npm 命令。它不会安装 VS Code 扩展。测试新版无需运行这条命令。
