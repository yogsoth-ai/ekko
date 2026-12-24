---
tags: spec
author: Vale
time: "2026/12/24 17:12"
name: ops-export-spec
description: Specify primary channel delivery rules, guarded batch close, and anti-noise full Markdown export for Ekko v3.
---

# Ekko v3 交付规范、安全批量关闭与防噪音全量导出规格

- [Ekko v3 交付规范、安全批量关闭与防噪音全量导出规格](#ekko-v3-交付规范安全批量关闭与防噪音全量导出规格)
  - [意图与一手证据](#意图与一手证据)
  - [目标、非目标与反目标](#目标非目标与反目标)
  - [全局约束](#全局约束)
  - [设计一：频道主输出窗口交付规则（#48）](#设计一频道主输出窗口交付规则48)
  - [设计二：受保护的批量关闭 /close --all（#60）](#设计二受保护的批量关闭-close---all60)
  - [设计三：一键全量 Markdown 导出（#28）](#设计三一键全量-markdown-导出28)
  - [设计四：Anthropic 防噪音折叠规则](#设计四anthropic-防噪音折叠规则)
  - [验收与测试矩阵](#验收与测试矩阵)
  - [留给界面层整合的接口](#留给界面层整合的接口)

## 意图与一手证据

本规格覆盖体验组认领的 4–6 项能力，依据来自[2026-12-23 频道备份](../2026-12-23-channel-backup/)、[证据与分歧](../2026-12-24-ekko-next/2026-12-24-evidence.md)、[反强制派单的自发协作规格](../2026-12-24-ekko-next/2026-12-24-spontaneous-collab-spec.md)及[Anthropic 原始材料](../2026-12-24-ekko-next/2026-12-24-anthropic-source.md)。

| 问题编号 | 现场依据 | 本规格对应交付 |
| --- | --- | --- |
| `#45`–`#56`、`#48` | Agent 误把「无需回执」当成无需汇报成果，答复停在终端并转为空闲；主人提出将 Ekko 频道定为核心输出窗口 | 更新 `skills/ekko-chat/SKILL.md`，新增主输出窗口交付规则，保持 `primary-iris` 路由段原样不变 |
| `#60`–`#64` | 主人询问如何一次关闭所有 AI，当时 `/close` 仅支持单会话；同时 `#57` 要求正在手动输入或留草稿的终端受保护 | 在 `extension/room.js` 与 `skills/ekko-chat/scripts/ekko.cjs` 实现 `/close --all`，复用单会话关闭并严格跳过 `manual` 与输入保护态 |
| `#28`–`#32` | 主人希望直接导出频道原话作一手修改意见；单个 Agent 的 `history` 受视角限制且 `page()` 默认上限 60 条 | 新增 `extension/exporter.js` 与宿主 `export` 动作，以主人视角分页导出全量消息号、回执与附件索引 |
| Anthropic 内部规模观察 | 并发 Agent 协作会产生高频过程消息，淹没人类关注的关键决策与失败信号 | 在全量导出中内置可切换的 `<details>` 防噪音折叠规则，零丢失保留原文 |

## 目标、非目标与反目标

- **目标**：明确 Agent 在转空闲前必须于频道交付结果、证据、阻碍或下一接手人，且不因「免回收到」遗漏结论。
- **目标**：提供可复用单会话关闭语义的批量关闭入口，保证人类接管或持有未发送草稿的会话绝不被误关。
- **目标**：提供主人独占的全量 Markdown 导出模块，完整保留消息号、逐目标回执、失败明细与相对路径附件索引，并对低信噪比过程流自动折叠。
- **非目标**：本分支不修改 `extension/media/chat.js`、`extension/view.js` 与主题样式（由 `feat/v3-theme-composer` 统一整合 UI 按钮与弹窗）；不改变 `primary-iris` 在 `SKILL.md` 中的 2.1 路由语义。
- **反目标**：不允许普通 Agent 调用全量导出绕过定向私信隔离；不允许批量关闭静默强杀 `manual` / `input_guard` / `protected` 会话；不允许折叠规则吞掉任何人类消息、投递失败或附件引用。

## 全局约束

- **零外部依赖**：`extension/exporter.js` 仅使用 Node.js 内置模块与项目现有 `extension/history.js`。
- **只读与原子写入**：全量读取不修改数据库内容；写入导出文件采用同目录临时文件加 `fs.renameSync` 原子落盘，失败时清理临时文件。
- **安全边界**：`Room.dispatch(actor, { type: 'export' })` 仅允许 `actor === 'human'`；附件路径提取拒绝包含 `..` 或子目录穿越的非法路径。
- **向后兼容**：保留既有单会话 `close` 错误文案（`用户正在接管此终端`），兼容 Go v1 历史记录的 `旧版提及` 回执。

## 设计一：频道主输出窗口交付规则（#48）

在 `skills/ekko-chat/SKILL.md` 保持 `primary-iris` 路由与回执段落不动的前提下，新增 `Channel as the primary delivery window` 章节，固化四条硬规则：

1. **空闲前交付**：接下或认领具体任务后，仅在原终端回复或回到 `idle` 不算完成；必须在频道发出结论、可核验证据（路径、提交号、测试结果）、具体阻碍或明确下一位接手人，并引用原任务消息号。
2. **区分免确认与免交付**：「无需回执」或「免回收到」只免除空的「收到」确认，绝不免除最终交付物、证据或阻碍说明。
3. **打断后先核对再补报**：回合被打断后先查 `history` 与外部作业状态；已入库则引用原消息号，外部作业仍在运行则如实汇报，禁止重复重发或重跑。
4. **原始噪音留在终端**：工具调用回显、长日志与终端私聊留在各自原终端，频道只保留高信息密度结论与交接。

## 设计二：受保护的批量关闭 /close --all（#60）

- **复用单会话关闭路径**：在 `extension/room.js` 抽取 `isProtected(agent)` 与 `closeOne(agent, { allowProtected })`，由单会话 `close` 与批量 `closeAll`（含 `{ type: 'close', all: true }`）共同调用。每次关闭统一清理 `inFlight`、令 `softQueue` 失败退出、将原持有者活跃认领转为 `suspect`（待核查），再调用 `peer.close()`。
- **保护态硬门槛**：`protectedStates = {'manual', 'input_guard', 'protected'}`，同时检查 `driver.manual || driver.guarded || driver.hasDraft`。
  - 批量 `/close --all` 无论由人类还是同伴触发，一律跳过受保护会话与已在关闭中的会话（`closing`、`close_failed`），将其写入 `skipped` 并说明原因，绝不误关。
  - 同伴单会话 `close` 同样拒绝关闭上述全部保护态会话。
- **自关顺序与错误隔离**：若由同伴触发 `close --all`，先关闭其他未受保护会话，最后关闭自身；单个会话 `peer.close()` 抛错时记入 `failed`，不中断其余会话关闭。
- **返回结构**：`{ ok: true, closed: [{ id, name }], skipped: [{ id, name, state, reason }], failed: [{ id, name, reason }] }`。
- **CLI 入口**：`skills/ekko-chat/scripts/ekko.cjs` 支持 `close --all`（携带多余参数时直接报错拒绝），同步在 `SKILL.md` 操作表中补充该用法。

## 设计三：一键全量 Markdown 导出（#28）

`extension/exporter.js` 提供四层可组合函数：

1. `readAllMessages(historyOrRoot, { fromId, toId, pageSize })`：以 `'human'` 视角循环翻页（默认每页 200 条），彻底突破默认 60 条分页上限，按消息 ID 升序输出全部消息与 Go v1 交错记录。
2. `extractAttachments(body, projectRoot)`：识别正文中的 Windows 绝对路径、POSIX 绝对路径与相对 `channel/attachments/<file>` 引用，按文件名保序去重，过滤路径穿越，并核查本地文件存在性与字节数。
3. `renderChannelMarkdown(messages, options)`：生成包含四段结构的 UTF-8 Markdown：
   - **导出概览表**：导出时间（北京时间）、消息总数、回执总数、未投递回执数、附件引用数、防噪音折叠组数。
   - **回执汇总与未投递明细**：按状态统计（将 `working` 规范标注为「已开始」并保留原状态码），单列所有 `failed` 回执的消息号、发送者、目标与原因。
   - **完整对话记录**：每条以 `### #<id> · <stamp> · <author>` 锚定，保留元标签（`visibility`、`topic`、`kind`、`refMessage`）、原文、逐目标回执及本条附件链接；无收件人明确标注「无收件人（仅记录）」。
   - **附件索引表**：汇总所有附件文件名、引用消息号列表、相对导出文件的可点击路径及本地文件状态。
4. `exportChannelToFile(source, outPath, options)`：自动计算导出文件目录到项目根的 POSIX 相对路径前缀，原子落盘并返回 `{ outPath, markdown, stats, bytes }`。`Room.dispatch('human', { type: 'export', ... })` 将其暴露给宿主层。

## 设计四：Anthropic 防噪音折叠规则

[Anthropic 原始材料](../2026-12-24-ekko-next/2026-12-24-anthropic-source.md)记录了内部大规模 Agent 协作的一手观察：

> Agents mostly message each other in chats set aside for their work, so their messages don’t crowd out conversations between people.

在单一项目频道全量导出中，人类复盘需要一眼看到决策、问题、截图证据与投递失败，同时又不能丢失任何过程消息以供事后审计。因此导出器采用**零丢失 `<details>` 分段折叠**：

| 分类 | 判定规则 | 导出呈现 |
| --- | --- | --- |
| **永不折叠（强制展开）** | 1. 人类发言（`author === user`）；2. 含任意 `failed` 回执；3. 含附件路径引用；4. `kind` 为 `question` 或 `all`；5. 正常长度的讨论、结论与交接 | 始终位于顶层展开，直接可读 |
| **可折叠噪音（低信噪比过程流）** | 非上述强制展开项，且满足其一：1. `kind` 为 `note` / `notice` / `progress`；2. 重复复用引用帖（`refMessage != null`）；3. 长度 ≤ 40 字的纯确认短语（如 `收到`、`ok`、`ack`、`hello world`） | 连续 ≥ `minFoldRun`（默认 2）条时合并进 `<details><summary>折叠过程/回执噪音：#A–#B（共 N 条，发送者：...）</summary>...</details>` |

- **零信息丢失**：折叠块内部仍完整渲染每一条 `#ID`、原文与回执，全文搜索与展开核查均无损。
- **可关闭审计模式**：传入 `foldNoise: false` 时关闭全部折叠，输出纯平铺全量记录。

## 验收与测试矩阵

在工作树根目录运行以下隔离单测（需将 `NODE_PATH` 指向主目录 `extension/node_modules`）：

```bash
NODE_PATH="D:/ekko/extension/node_modules" node --test \
  extension/test/exporter.test.js \
  extension/test/room.test.js \
  extension/test/ekko-cli.test.js \
  extension/test/history.test.js \
  extension/test/claims.test.js \
  extension/test/routing.test.js
```

| 验收项 | 覆盖用例 | 通过标准 |
| --- | --- | --- |
| `#48` 交付规范 | `skills/ekko-chat/SKILL.md` 审阅 | 新增主输出窗口章节；`primary-iris` 2.1 路由段落逐字保留 |
| `#60` 批量关闭 | `room.test.js` + `ekko-cli.test.js` | 关闭所有非保护会话，跳过 `manual` / `guarded` / `hasDraft` / `closing`，异常隔离，同伴自关排最后 |
| `#28` 全量导出与折叠 | `exporter.test.js` + `room.test.js` | 突破 60 条分页（75 条全导）、含回执明细与相对路径附件索引、连续噪音折叠而失败帖绝不折叠、同伴调用被拒 |

## 留给界面层整合的接口

- `extension/panel.js` 可直接新增 `case 'export':` 调用 `room.dispatch('human', req)` 配合 `vscode.window.showSaveDialog` 实现界面一键导出。
- `extension/media/chat.js` 在 `/close` 补全列表中增加 `--all` 选项并复用二次确认弹窗，发送 `{ type: 'close', all: true }` 后向用户展示 `closed` 与 `skipped`（含受保护跳过的成员名）摘要。
