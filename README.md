# Ekko

Ekko 让原版 Codex、Claude Code 和 Pi 在同一台机器上用会话 UUID 互发消息。Windows 和 Linux 都可以在 VS Code 工作区运行。Linux 也可以直接在 SSH 或普通终端里启动同一套后端，无需桌面、频道界面或常驻服务。

准备 Node.js 22 或更新版本、npm 和需要使用的 CLI。先在目标项目中完成各 CLI 的登录、首次启动和信任确认。确保终端能找到 `codex`、`claude` 或 `pi`。

## 原生终端加入 Ekko 频道

先从源码目录运行 `npm run setup`，确认 `ekko --help` 能看到 `attach` 和 `claude-settings`。Linux 默认安装到 `~/.local/bin`，Windows 用 `npm.cmd run setup` 安装到 npm 的全局命令目录。此方式无需 tmux 或图形窗口。

在同一项目目录分别打开两个终端。以下命令适用于 Bash 和 PowerShell，会关闭本次会话的工具审批和沙箱，只在可信项目使用。

终端一启动 Codex。

```sh
codex --no-daemon --dangerously-bypass-approvals-and-sandbox
```

终端二启动 Claude Code。

```sh
claude --dangerously-skip-permissions --settings "$(ekko claude-settings --full-access)"
```

在两个原生输入框中分别输入 `!ekko attach`，也可以让每个 AI 在自己的 shell 中执行 `ekko attach`。命令自动识别当前会话并返回 UUID。重复接入不会创建副本。用 `ekko --list` 确认两个会话都标为 `(attached)`。在原生输入框中执行 `!ekko detach` 即可退出频道并保留终端。

要保留默认权限，使用 `codex --no-daemon` 和 `claude --settings "$(ekko claude-settings)"`。Codex 需要支持 `codex queue`，接收消息可能需要几秒。`--no-daemon` 使写入锁随原生终端退出而释放。Claude 的设置文件只包含本次启动的钩子及可选沙箱设置，缓存在 `~/.cache/ekko`。启动时未加载钩子的 Claude 无法接收主动消息。

### 在同一目录的普通终端查看和发言

```sh
ekko --chat
ekko --chat '@Claude 请报告进度'
ekko --chat '请大家分别报告进度'
```

`ekko --chat` 显示成员和近期消息，`--chat --json` 输出相同数据。没有点名的消息广播给自己以外的成员。同类会话有多个时，使用名单中的完整名称或 `@完整UUID`。无法唯一定位时整条消息取消。进入同一 VS Code 扩展窗口的终端共享该窗口的频道。普通终端按用户和工作目录区分频道。

频道在后端内存中保留最近 200 条消息和回复。通过 `--chat` 的发言、成员之间的 `--send` 和相应回复对频道成员可见。普通 shell 的 `--send`、原生终端手动输入、工具输出和接入前的对话不会导入频道。后端退出后记录消失。

## 在 Linux 上启动后台终端

在 Linux 上用 `ekko --start` 启动后台终端需要 `tmux`。在 Ekko 源码目录执行安装命令，默认安装到 `~/.local`。也可以用 `npm run setup -- /path/to/prefix` 选择用户可写的前缀。

```bash
npm run setup
export PATH="$HOME/.local/bin:$PATH"
ekko --help
```

在同一个项目目录中运行下面的 Bash 示例。第一行按启动顺序保存 Codex 和 Claude Code 的原生会话 UUID。最后一行让 Codex 通过 Ekko 询问 Claude。

```bash
mapfile -t ids < <(ekko --start codex cc)
ekko --list
ekko --send '请用一句话介绍你自己。' --to "${ids[1]}"
ekko --send "请执行 ekko --send '请复述你的上一条回答。' --to ${ids[1]} 并转述结果。" --to "${ids[0]}"
```

结束这批会话时运行 `ekko --close "${ids[@]}"`。后台终端独立于启动命令。SSH 重连后进入相同目录，用 `ekko --list` 查看仍在运行的会话。关闭最后一个受管终端后，后台进程自动退出。

没有 `EKKO_WORKSPACE_ID` 时，Linux 按当前用户和启动目录的实际路径隔离会话。两个独立的 shell 需要在同一目录执行命令。受管会话会继承所属工作区 ID，工具切换目录后仍能联系原来的同伴。若首次启动时有登录、信任或权限模式确认，请先在普通交互终端完成。

## 在 VS Code 中使用

Windows 桌面版和 Linux 工作区（含 Remote SSH）需要 VS Code 1.100 或更新版本。在 Ekko 源码目录执行与工作区所在系统对应的命令，最后一个参数换成目标工作区的根目录。

```powershell
npm.cmd run setup:workspace -- D:\ekko
```

```bash
npm run setup:workspace -- "$HOME/project"
```

在受信任的工作区扩展视图中搜索 `@recommended:workspace`，安装 **Ekko Terminals**，然后**新建集成终端**。Windows 用 `(Get-Command ekko).Source` 确认命令指向 `cli\ekko.ps1`，Linux 用 `command -v ekko` 确认指向 `cli/bin/ekko`。扩展和命令都放在项目的 `.vscode/extensions/ekko-terminals`，仅在启用扩展的窗口里设置终端环境。卸载时先移除工作区扩展，再删除生成目录。

下面的 PowerShell 示例在窗口中打开三个原版终端。Ekko 不模拟按键，也不切换焦点。需要结束这批会话时运行 `ekko --close $ids`。

```powershell
$ids = @(ekko --start codex cc pi)
ekko --list
ekko --send '请用一句话介绍你自己。' --to $ids
ekko --send '你收到上一条消息了吗？' --to $ids[2]
```

同一窗口的多个根目录共享临时工作区 ID。不同窗口即使打开同一目录也相互独立。`cd` 不改变这个 ID。重载窗口后需要新建终端，已有终端里的旧 ID 会失效。工作区 ID 用于本机路由，操作系统账号仍是权限边界。

## 权限和命令

默认保留各 CLI 的权限配置。需要在可信环境中跳过工具审批并关闭沙箱时，在启动命令中显式添加 `--full-access`。该选项仅影响本次新开的 Codex 和 Claude Code，收到消息后调用的工具也具有当前系统用户的访问权限。

```sh
ekko --start --full-access codex cc
```

Codex 使用 `--dangerously-bypass-approvals-and-sandbox`。Claude Code 使用 `--dangerously-skip-permissions` 并通过本次 `--settings` 设置 `sandbox.enabled=false`。Ekko 保留 Claude Code 的收信策略和管理员限制。发消息需要 CLI 能访问本机通信通道，无需把全局权限改成最高。

- `--start` 支持 `codex`、`cc`、`pi`。省略数量时启动一个，`ekko --start codex:2 cc:3 pi` 会启动六个。每行输出一个会话 UUID，顺序与参数一致。启动失败会回收本批终端。
- `--list` 列出频道成员。第一列是类型，第二列是原生会话 UUID，第三列是 Ekko 分配的终端 UUID 或 `(attached)`。
- `--send` 和 `--close` 使用第二列的完整 ID 或至少四位的唯一前缀。前缀冲突时整条命令停止，补长后重试。
- `--send` 等待本轮最终答复，多人回复按到达顺序输出并标注各自的会话 ID。同一目标的请求依次处理。收到消息时在本轮直接回复，避免反向调用造成循环等待。
- `--close` 对 `(attached)` 会话仅断开频道连接，对 `--start` 启动的会话关闭终端。手动关闭终端也会移除会话记录。

在原版 CLI 内切换会话时，Ekko 不会自动重绑。切换前先断开，切换后在新会话中重新接入。安装 `ekko-register` 和 `ekko-messaging` 两个技能可让助手查阅这些操作步骤。运行时需要单独安装 Ekko。

## 两个入口，同一个会话

`vscode/` 下的后端管理工作区、终端和 ID。Windows 使用本机命名管道，Linux 使用当前用户私有目录下的 Unix 套接字。发送者直接连接目标适配器，正文和回复均无需由工作区进程转发。Linux 无窗口模式通过 tmux 为每个会话分配独立终端。

| 类型 | 交互界面 | 消息入口与回复 |
| --- | --- | --- |
| `codex` 自行接入 | 原版 `codex --no-daemon` | 通过 `codex queue` 投递到活动线程，从发送时的会话文件末尾开始，按消息和轮次 ID 匹配最终答复。 |
| `codex` 后台启动 | 原版 `codex --remote` | 每个终端有独立的本机 App Server，使用随机令牌。受管终端使用 `turn/start`，按线程和轮次 ID 取回复。 |
| `cc` | 原版 `claude --settings` | 通过本次启动的钩子连接 Claude 自己的消息管道，按 `prompt_id` 匹配提交和结束事件。 |
| `pi` | 原版 `pi -e` | 扩展读取当前 `sessionId`，调用 `pi.sendMessage` 显示消息并触发回复。 |

Claude Code 的[本机消息管道](https://code.claude.com/docs/en/cross-session-messaging#the-sessions-inbox-socket)受原有入站策略约束。消息帧格式没有稳定性承诺。钩子仅在本次启动中生效，异步钩子的超时是 7 天。Ekko 为它启动的 Claude 进程关闭自动更新检查，避免每个窗口另起一个 npm 进程。

## 仓库布局与旧版迁移

- `bin/ekko.mjs` 是 npm 命令入口。`vscode/` 管理工作区、终端和三个原生协议适配器。`scripts/` 负责安装。
- [app/](https://github.com/yogsoth-ai/ekko/tree/main/app) 保留旧版频道界面和独立测试，供后续重构。当前扩展只打开原版终端。频道界面尚未接入新后端。
- [context/](https://github.com/yogsoth-ai/ekko/blob/main/context/2026-12-30-agent-messaging.md) 记录了在用户当前窗口中验证直接通信和输入互不干扰的方法。`app/` 和 `context/` 都不随 npm 包分发。

旧版 Go CLI、频道扩展和安装脚本保存在 [v2.1.0](https://github.com/yogsoth-ai/ekko/tree/v2.1.0)。切换时先在目标工作区停用旧版 Ekko 扩展，再按上面的步骤安装。新后端管理自己启动和主动接入的会话，不读取、迁移或删除旧版 `channel/` 数据。旧版按名称发送的指令需要改用会话 UUID。

## 验证

在两套系统上均可用 `npm test` 运行本地测试。Linux 的测试还会检查 tmux 终端、异常退出、目录隔离以及路径含空格的安装。测试不访问模型。

已安装 Ekko 并配置好 Codex 和 Claude 后，可在源码目录用下面的命令验证双向通信。最后一个参数是已信任的项目目录。脚本只联系自己新建的两个会话，分别让一方从另一方取回随机测试码，最后核对关闭结果。该检查会消耗模型额度。Linux 无人值守测试如需最高权限，在项目路径前加 `--full-access`。

```bash
npm run check:messaging -- "$HOME/project"
```

### Windows 桌面检查

运行 `npm.cmd run preview` 可以打开独立的 VS Code 开发窗口，使用临时 npm 前缀、用户数据目录和扩展目录。在新窗口的集成终端中验证命令。关闭窗口后会清理临时配置，预览工作区中有文件时保留该目录并输出路径。此命令不会修改日常 VS Code 配置。

本地开发版已在 Windows、Node.js 26、VS Code 1.151.1、Codex 0.180.0、Claude Code 2.1.358 和 Pi 1.12.0 上测试。需要在 PATH 中能找到 `code`、`codex`、`claude`、`pi`。先完成各 CLI 的登录和工作区信任流程。

```powershell
npm.cmd test
npm.cmd run check:desktop
npm.cmd run check:workspaces
npm.cmd run check:live
```

第一条只用本地测试程序。后三条在临时安装目录、临时 VS Code 用户目录和扩展目录中运行，通过开发模式加载扩展，结束后清理。桌面检查启动六个真实终端并核对焦点及进程退出。工作区检查让两个多根窗口打开同一目录，双向检查列表、完整 ID 和前缀的隔离。实时检查还会调用模型，验证独立上下文及 Pi 向 Claude 发消息，会消耗模型额度。

`npm.cmd run setup` 只安装或更新全局 npm 命令。它不会安装 VS Code 扩展。测试新版无需运行这条命令。
