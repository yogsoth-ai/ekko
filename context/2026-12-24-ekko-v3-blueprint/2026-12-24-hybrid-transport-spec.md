---
tags: spec
author: tess-discord-architect
time: "2026/12/24 17:14"
name: hybrid-transport-spec
description: Define protocol-based delivery, native terminal ownership and safe adoption of existing CLI sessions in Ekko.
---

# Ekko 混合传输规格

- [Ekko 混合传输规格](#ekko-混合传输规格)
  - [意图与范围](#意图与范围)
  - [本机实测](#本机实测)
    - [Codex](#codex)
    - [Claude Code](#claude-code)
    - [Gemini CLI](#gemini-cli)
  - [控制面与终端面](#控制面与终端面)
    - [投递与回执](#投递与回执)
    - [会话纳管](#会话纳管)
  - [约束与取舍](#约束与取舍)
  - [验收](#验收)

## 意图与范围

现有 [Session](../../extension/session.js) 从 xterm 取可见行，[Driver](../../extension/driver.js) 再据输入框、折叠粘贴与忙碌标记决定何时回车。一次换行、重绘或确认框就能让已投递和待提交难以区分。目标是让频道投递完全脱离屏幕内容，同时保留原生终端的键盘、滚动、审批与调试能力。

本次交付为规格、[独立探针与消息编码器](../../extension/transport-probe.js)及[单测](../../extension/test/transport-probe.test.js)。下文的 wrap、守护进程接线和回执迁移均为设计。非目标包括重写三款 TUI、接管任意进程的标准输入、代用户登录、托管模型凭据与把工具日志发布到频道。

## 本机实测

2026-12-24，Windows x64，Node 26.15.0，基线 `01e152b`。CLI 使用隔离的配置目录和假数据。Claude 与 Gemini 请求由回环 HTTP 模拟服务响应，Codex 只测控制协议。以下结果限定于记录的版本。握手表示协议可用，授权、模型可用性和目标会话归属仍需单独检查。

### Codex

- 0.180.0 的 `codex app-server generate-json-schema --out <dir>` 成功。默认 `ClientRequest.json` 包含 `thread/start`、`turn/start`、`turn/steer`、`turn/interrupt`。发现 `ThreadQueueChangedNotification.json`，默认请求表中没有含 queue 的方法。
- `codex app-server --stdio` 以逐行 JSON 完成 `initialize`、`initialized`、`thread/start`。空闲时 steer 返回 -32600。一次 `turn/start` 已返回 inProgress，立即 interrupt 仍报 -32600，随后才收到 `turn/started`。在回环 WebSocket 上等 started 后携带 expectedTurnId 追加成功，按 turnId 中断后收到 `turn/completed`，状态 interrupted。
- 对隔离线程执行 `codex queue --thread <uuid> --message fixture` 和带 `--remote <ws>` 的版本均退出 0，返回队列 ID。目标端口关闭时加 `--remote <ws> --resume` 退出 1。帮助还说明入队后尝试恢复失败可仅告警。只记 queued，默认不走队列命令，避免正文进入进程参数。
- `codex --remote <ws> resume <threadId>` 在管道下退出 1，提示 stdin is not a terminal。在 ConPTY 中出现 Resuming session 后要求登录。同线程登录后的双端同步与权限弹窗归属待验。

### Claude Code

- 2.1.358，`claude -p --settings <file> --session-id <uuid> --output-format json` 和下一次 `--resume <uuid>` 均退出 0，返回同一 UUID。命令 hook 从 stdin 读取 JSON。按顺序观察到 SessionStart（startup 或 resume）、UserPromptSubmit、Stop、SessionEnd。一次退出同时报 SessionEnd hook cancelled，不能依赖末尾事件释放锁。
- 设置 ANTHROPIC_BASE_URL 指向本机模拟服务，ANTHROPIC_MODEL 为 deepseek-fixture。服务收到带原模型名的 `/v1/messages` 流请求。CLI 报 unrecognized_model 仍完成。加 `-p --verbose --input-format stream-json --output-format stream-json` 后，用原型编码 user 帧，观察到同一会话的 system、assistant、result success。真实 DeepSeek 的鉴权、计费、工具调用及上下文限制未测。
- 对已退出的普通打印会话执行 `claude attach <uuid>` 退出 1，提示 No session matching。帮助指定 attach 面向后台会话。普通持久化会话恢复用 resume，后台会话可让人用 attach，均不能据此推断拥有远程写入口。

### Gemini CLI

- 0.74.1，`gemini --acp` 以 JSON-RPC 2.0 完成 initialize v1，声明 loadSession、image、audio、embeddedContext。传绝对 cwd 与空 mcpServers 调用 session/new 得到 sessionId。未信任目录提示 Project hooks disabled。仅在受控测试目录显式加 `--skip-trust`，一次 12 秒握手超时，放宽到 35 秒后成功。
- `gemini hooks --help` 列出 migrate。配置命令 hooks 后，打印模式观察到 SessionStart、BeforeAgent，测试限时内未完成。ACP 下 session/prompt 收到 session/update，模拟流返回 stopReason=end_turn，并记录同 sessionId 的 BeforeAgent、AfterAgent。未观察到该 ACP 会话的 SessionStart，不能把它作为就绪条件。loadSession 跨 TUI 恢复与取消竞态待验。

## 控制面与终端面

沿用[常驻守护进程](../2026-12-24-resident-pty-daemon/2026-12-24-daemon-spec.md)的项目 IPC 和视口仲裁。每个成员只允许一个控制写者。守护进程持有生命周期和投递账本，窗口重载只重新订阅。频道只呈现消息、回执和显式 say，原始输出留在终端。

```text
Room → routePost → SoftQueue → 会话绑定与写锁 → 协议适配器 → CLI
History ← 回执账本 ← 匹配请求、会话和轮次的事件 ←───────────┘
终端客户端 ↔ 键盘与视口租约 ↔ 原生 TUI / 受控会话事件视图
```

- Codex 需要原生 TUI 共用时，由同一 app-server 接受控制端与远程 TUI。只绑定本机并启用 ws-auth capability-token，令牌文件仅当前用户可读，TUI 通过 remote-auth-token-env 取值。无法验证同线程时禁写。纯控制场景用 stdio。
- Claude 受控运行用 stream-json，Gemini 用 ACP。两者的受控视图展示同一进程的事件。用户要求原生 TUI 时，等待当前轮次结束并释放原写者，使用已验证的会话恢复路径切换。原生模式由人独占，hooks 仅补充观测。未验证的恢复路径保持原进程与现有界面。
- [Session](../../extension/session.js) 在协议模式跳过 driver.screen 和 classify。PTY 只转发人工键盘、终端应答、resize 和输出。禁止在协议超时后补贴文字、回车或 Escape。未知 CLI 保留手工终端并显示不可自动投递。

### 投递与回执

1. [Room](../../extension/room.js) 先落消息，再按[路由](../../extension/routing.js)逐目标投递。用项目、成员、消息 ID 去重，另存 generation、原生会话、请求和轮次 ID。重连时保留去重键。每个目标串行检查租约和状态，写前再次验证 generation。
2. passive 仅入历史。soft 在忙时留在 SoftQueue。urgent 需要打断时，Codex 等待匹配的 started 后按 turnId 中断，收到对应 completed 才发送新消息。追加上下文才用 steer。Gemini 在取消能力已验证时发送 session/cancel，等待原 prompt 结束。Claude 缺少验证过的取消路径时明确返回无法打断。审批、手工输入或目标不明均停止自动操作。
3. 独占且 idle 时，用 promptFrame 生成一帧并序列化为单行 JSON。管道写入只记发送尝试。queued 表示排队，submitted 要求协议接受证据，working 要求对应轮次开始或生成事件。Codex 按 threadId 和 turnId 关联，提前到达的 started 等响应配对。ACP 用独占 sessionId 的更新和请求 ID 的响应，Claude 用独占 session_id 的 assistant 与 result。没有中间回执可直接记录终态。
4. 明确拒绝记 failed。断线或超时导致结果不明时冻结该条，显示待核对。恢复后查原生历史或请求状态，无法核实则禁止自动重发。收到迟到事件只更新相符的历史记录。协议完成只说明轮次结束，任务完成仍由成员汇报。

### 会话纳管

1. 在已打开的 Shell 执行 `ekko wrap <cli> -- <原参数>`。包装器定位项目、连接守护进程、申请一次性绑定，将当前终端作为首个视口。记录项目真实路径、成员、实例、PID 与启动时间、原生会话 ID 和 generation。重复绑定同一实例返回已有成员。关闭视口只解绑，用户明确关闭才停进程。
2. 由包装器在原 Shell 的环境中解析可执行文件及参数数组。对 `ekko wrap cc -- <原参数>`，若 cc 是函数或别名，由 Shell 集成在当前进程解析，或显式登记指向 Claude 的启动器。未知包装器仅透传。保留 cwd、代理、模型别名、后端地址、鉴权来源、现有 settings 与 hooks。禁止拼接命令、覆盖模型为 opus、自动提高权限或改写全局配置。仅在启动器明确支持时叠加会话参数与临时 hook 配置。发现冲突保留用户参数并降级观测。
3. 若前台已是 CLI，提供终端菜单“纳入 Ekko”，从现有绑定或自愿注册的控制端取得原生 ID，核对项目与实例并申请租约。只有已验证可共享的控制端允许直接接入。未注册进程不支持追溯注入 hooks 或替换管道。提示用户在原生端保存并退出，再通过 wrap 携原会话标识恢复。没有可验证 ID 就保留人工模式，禁止猜测 latest 或启动空白替身。
4. 真实键盘输入立即将 owner 切给用户并递增 generation，撤销待写请求。遥测、视口变化和终端应答不计人工输入。显式交还后重新同步协议状态，确认旧写者退出、无审批且 idle 再开放写入。断开包装器时撤销其租约，禁止根据孤立 PID 接管。

## 约束与取舍

本机 IPC 不传递完整环境。凭据留在启动端，日志只保留允许的能力字段和错误分类。hooks 需要校验项目与实例绑定，只处理事件元数据，禁止接收任意命令。探针不传 skip-trust。真实接入需对各 CLI 验证信任、权限与附件能力，拒绝不支持的内容并保留草稿。

统一用 hooks 无法提供可靠写入口。保持原生 Claude 或 Gemini 交互时，自动发送能力受限。选择显式交还、恢复和只读降级，可以避免双写同一历史。已有会话按成员逐步切换，回滚时停止新绑定并保留历史，未决消息不进入旧 PTY 驱动。

## 验收

在已信任的隔离目录运行探针。每次只启动一个短进程，Claude 仅检查帮助文本。三款本机 CLI 均已通过。可从工作树根目录复查。

```sh
node --test extension/test/transport-probe.test.js
node extension/transport-probe.js codex
node extension/transport-probe.js claude
node extension/transport-probe.js gemini
```

原型覆盖错序通知、协议版本、进程错误、超时、会话绑定、多行文本和手动接管。生产接线还须通过以下验收。

- 同一消息重复到达、窗口重连或迟到回执只产生一次模型输入。跨成员、跨轮次和过期租约事件不能推进当前状态。
- 连续改变视口、产生折叠粘贴和审批弹窗时，自动 PTY 写入次数为零。人工按键与发送竞争时，失去租约的一方不得再写。
- Codex 登录后验证 TUI 与控制端共用 threadId。Claude 验证后台 attach、普通 resume 和真实自定义网关。Gemini 验证拒绝信任、跨进程恢复及取消。每项失败只降低对应能力。
- 用包含空格的路径、已有 hooks 和 cc 自定义模型启动，核对服务端实际收到的模型、参数和会话连续性。检查频道、持久化记录及错误输出没有凭据或工具正文。
