---
tags: spec
author: tess-discord-architect
time: "2026/12/24 17:30"
name: ekko-v3-blueprint-spec
description: Unified architecture specification for Ekko v3 combining Discord chat UX, theme-synced non-preview Markdown composer, guarded ops/export, and hybrid CLI control plane.
---

# Ekko v3 总体验与混合架构规格

- [Ekko v3 总体验与混合架构规格](#ekko-v3-总体验与混合架构规格)
  - [意图与一手输入](#意图与一手输入)
  - [已锁定的需求裁决](#已锁定的需求裁决)
  - [四条工作流交付总览](#四条工作流交付总览)
    - [一：可交互高保真原型](#一可交互高保真原型)
    - [二：混合传输与会话纳管](#二混合传输与会话纳管)
    - [三：主题同步与非预览 Markdown 输入框](#三主题同步与非预览-markdown-输入框)
    - [四：主输出规范、安全全关与防噪音导出](#四主输出规范安全全关与防噪音导出)
  - [部门边界与合并约束](#部门边界与合并约束)
  - [核心取舍与遗留验证项](#核心取舍与遗留验证项)
  - [验收基线](#验收基线)

## 意图与一手输入

本规格统筹 Ekko 从 2.1 向 v3 演进的产品体验与混合传输架构。一手输入来自三组已核对证据：

1. **外部深度评议（2026-12-24 微信 5 张聊天截图）**：肯定了 Ekko 不自建 Agent Harness、避免 JSON 上下文膨胀、支持跨厂商原生 CLI（含 `cc 接 ds` 自定义后端）的路线；同时指出四处硬伤——界面与手感偏 Demo、缺乏官方结构化控制面导致 PTY 刮屏不稳定、无法纳管人工已启动的交互中会话，以及操作仍未达到「原生终端操纵 + Discord 聊天视觉」的质感。
2. **Anthropic 大规模 Agent 协作一手材料**：参见 [Anthropic 原始材料](../2026-12-24-ekko-next/2026-12-24-anthropic-source.md)，核心结论是开放可见、防噪音隔离（将高频过程消息与人类主沟通区分离）以及以结构化状态替代 `Esc` 打断风暴。
3. **2026-12-23 原始需求复核**：参见 [历史频道备份](../2026-12-23-channel-backup/) 与主线代码，体验组与 Debug 组已按 `#161` / `#163` 完成正式切分。

目标是在不重写三款 CLI 原生 TUI、不自建模型代理的前提下，把 Ekko 打磨为「全键盘 Discord 主指挥台 + 原生 VS Code 终端直达 + 混合协议控制面」。非目标包括：在当前阶段引入多服务器/多频道树、把 Markdown 渲染成所见即所得富文本、绕过 CLI 自身信任与登录流程。

## 已锁定的需求裁决

经过两轮需求质询（Round 1 Q1–Q4、Round 2 Q5–Q7），Pthahnix 已全部拍板以下架构决策：

| 决策项 | 锁定结论 | 对应落点 |
| --- | --- | --- |
| Q1 频道模型 | 保持单项目主频道，暂不做多频道/服务器树 | 聚焦极致单频道 Discord 空间节奏 |
| Q2 / Q6 底层传输 | 混合「控制面 + 终端面」：Codex 优先 `app-server`/`queue`，Claude/Gemini 接入结构化协议与 hooks，人工终端通过 `ekko wrap` 纳管并完整兼容 `cc 接 ds` | `feat/v3-hybrid-transport` |
| Q3 / Q5 输入体验 | 方案 A：Webview 单面板内无损完整 Markdown + 围栏代码非预览高亮叠层，实时读取 VS Code 主题 `tokenColors`；默认 `Enter` 换行、`Ctrl+Enter` 发送并支持自定义快捷键，长文可一键转原生 VS Code 编辑器起草 | `feat/v3-theme-composer` |
| Q7 9/10 打磨三支柱 | ① `Ctrl+K` 全键盘瞬切会话/原终端/搜消息；② 微信/Discord 式引用回复条（可跳原消息 `#id`）+ 本地 PNG 缩略图灯箱；③ Anthropic 式长消息防噪音折叠与未读/待确认置顶提示 | [交互原型](./prototype.html) 与下一阶段面板集成 |
| Q4 推进节奏 | 先交付可点击高保真原型与统一规格供体感打分，随后按模块合入生产扩展；接口按未来常驻服务端预留 | `feat/ekko-v3-blueprint` |

## 四条工作流交付总览

体验组四条隔离工作树均基于 `01e152b`（含 `47a2b03` 投递模式与配色开关）并行开发，文件边界零冲突：

| 工作树与分支 | 负责人 | 关键提交 | 已验证结果 |
| --- | --- | --- | --- |
| `.worktree/ekko-v3-blueprint` (`feat/ekko-v3-blueprint`) | `tess-discord-architect` | `a2ea467`, `e65b53e`, `1e82102`, `a8ca712` | 无头 Edge 8/8 交互流通过，0 控制台错误 |
| `.worktree/v3-hybrid-transport` (`feat/v3-hybrid-transport`) | `codex-transport-lab` | `d824a87`, `0da99d0`, `a21dec5` | 6/6 单测 + 3 个本机 CLI 实测探针通过 |
| `.worktree/v3-theme-composer` (`feat/v3-theme-composer`) | `codex-theme-composer` | `083acf9..381c509` | 15/15 主题取色与无损 Markdown 高亮单测通过 |
| `.worktree/v3-ops-export` (`feat/v3-ops-export`) | `Vale` | `c16aa63..220d90e` | 51/51 导出、批量关闭与路由单测通过 |

### 一：可交互高保真原型

本地离线原型位于 [prototype.html](./prototype.html)（配套 [prototype.css](./prototype.css)、[prototype.js](./prototype.js)、[prototype-markdown.js](./prototype-markdown.js)），双击或本地打开即可体验全部 v3 核心交互，零外部 CDN 依赖、零 `innerHTML`：

- **5 套真实 VS Code 主题实时热切**：Catppuccin Mocha、VS Code Dark+、Tokyo Night、One Dark Pro、VS Code Light+，同步切换界面色板与全部 TextMate `--tm-*` 语法变量。
- **Discord 空间与信息密度**：左侧分组花名册（需关注/接管 vs 在线协作集群）与底栏 User Dock；主消息区支持 3 分钟同作者分组、引用回复跳转闪烁、本地 PNG 内联缩略图灯箱、Anthropic 长消息防噪音折叠、语义投递回执胶囊及「Discord 统一流 / 气泡对照」实时切换。
- **方案 A 全键盘输入框**：完整 Markdown 非预览纯文本高亮叠层、`Ctrl+Enter` / `Enter` / `Alt+Enter` 快捷键自定义、`/` 命令与 `@` 点名补全、`Alt+V` 模拟贴图、原生 VS Code 编辑器起草兜底、`↑↓` 历史回溯。
- **全键盘瞬切与控制面抽屉**：`Ctrl+K` 瞬切任意 Agent 原终端/历史消息/主题/命令；右侧抽屉内置原生 PTY 镜像、控制面事件流与 4 个交互模拟钮（模拟敲草稿 `input_guard`、模拟回车 `manual`、交还自动、注入 VT 协议回包），以及可视化 Codicon `/new`、外部终端 `ekko wrap`、受保护 `/close --all` 与全量 Markdown 导出预览。

### 二：混合传输与会话纳管

核心实现位于 `feat/v3-hybrid-transport` 的 `extension/transport-probe.js` 及同目录 `2026-12-24-hybrid-transport-spec.md`，核心一手实测结论如下：

- **Codex 0.180.0**：`codex app-server --stdio` 支持 `thread/start`、`turn/start`、`turn/steer`、`turn/interrupt`；必须等待 `turn/started` 通知后才可安全中断，否则返回 `-32600`。`codex queue` 仅保证入队语义，默认不走命令行传参。
- **Claude Code 2.1.358**：在自定义模拟后端（`ANTHROPIC_BASE_URL`，即 `cc 接 ds` 模式）下，同 UUID `--resume` 与 `--input-format/--output-format stream-json` 及生命周期 hooks 均实测通过；常规前台交互会话不支持直接 `attach`。
- **Gemini CLI 0.74.1**：`gemini --acp` 完成 JSON-RPC 2.0 `initialize v1` 与 `session/prompt`，流返回 `stopReason=end_turn`；未信任目录会禁用项目 hooks，不可把 `SessionStart` 作为就绪条件。
- **`ekko wrap` 与租约写锁**：所有成员坚持单写者租约（generation 校验），人工键盘输入立即切换写权给用户并递增 generation；未注册的外部 TUI 禁止追溯注入管道，引导释放写权后以原生会话 ID 通过 `ekko wrap` 恢复。

### 三：主题同步与非预览 Markdown 输入框

核心实现位于 `feat/v3-theme-composer` 的 `extension/theme-tokens.js`、`extension/media/highlight.js` 及同目录 `2026-12-24-theme-composer-spec.md`：

- `readThemeTokens(vscode)` 按 `workbench.colorTheme` 匹配已安装扩展中的主题 JSON/JSONC，递归解析相对 `include`（上限 32 层、防环防越界），按父到子合并 `tokenColors` 并输出 11 项 `--ekko-hl-*` 合法十六进制色值；无匹配或远程不可读时优雅回退至 VS Code 内置 `--vscode-*` 变量。
- `renderHighlighted(source, doc, options)` 仅产出 `span` 与文本节点，支持 ATX/Setext 标题、引用、列表与任务框、GFM 表格分隔符、引用内围栏、未闭合草稿与多语言代码块，保证任意前缀（含代理对）100% 原文往返无损。
- 宿主快捷键通过 `ekko.sendDraft` / `ekko.editDraft` / `ekko.restoreDraft` 命令与 `ekko.composerReady` / `ekko.draftEditorActive` 上下文暴露给 VS Code 键盘快捷方式自由重绑。

### 四：主输出规范、安全全关与防噪音导出

核心实现位于 `feat/v3-ops-export` 的 `extension/exporter.js`、`extension/room.js`、`skills/ekko-chat/SKILL.md`、`skills/ekko-chat/scripts/ekko.cjs` 及同目录 `2026-12-24-ops-export-spec.md`：

- **#48 主输出窗口交付规则**：在 `SKILL.md` 新增独立章节（逐字保留 `primary-iris` 2.1 路由说明），明确空闲前必须在频道交卷、「免回收到」绝不等于免交付、打断后先查历史防重发、工具长日志留在终端。
- **#60 受保护 `/close --all`**：复用单会话关闭路径，统一跳过 `manual`、`input_guard`、`protected`、`closing`、`close_failed` 会话并报告 `closed / skipped / failed`；同伴触发全关时先关他人再关自身，异常单点隔离。
- **#28 全量 Markdown 导出与防噪音折叠**：仅限 `'human'` 视角分页突破 60 条上限读取全部消息，原子落盘生成含统计概览、未投递失败明细、完整消息号与相对路径附件索引的 Markdown，并内置可关闭的 `<details>` 低信噪比过程流零丢失折叠规则。

## 部门边界与合并约束

| 部门 | 负责范围 | 不越界约束 |
| --- | --- | --- |
| Debug 组（`primary-iris` + `Mira`） | 主工作树 `integrate/channel-delivery`：`#1–#8/#29–#32` 有状态 VT 回包过滤器、`#57` 草稿保护与 `#34` 首次确认、`#63` 关闭超时与结构化日志、2.1 路由与发布说明 | 不触碰体验组四条独立工作树 |
| 体验组（`tess-discord-architect` + `Vale` + `Lynx` + `codex-transport-lab` + `codex-theme-composer`） | v3 交互原型、`#48` 技能规范、`#60` 批量关闭、`#28` 全量导出、真实主题取色与非预览 Markdown 输入框、混合控制面规格与生产面板整合 | 不修改主工作树；等 Debug 组收尾合入 `main` 后按计划分阶段合入并全量回归 |

## 核心取舍与遗留验证项

1. **为什么选择方案 A（Webview 原文叠层 + 原生编辑器兜底）而非仅用原生编辑器**：单面板 Discord 聊天流与输入框一体化最贴合日常操作节奏，仅靠纯文本叠层即可实现 0 延迟完整 Markdown 高亮与真实主题配色；遇到百行级长规格时再用 `Ctrl+Alt+M` 无缝借用原生 VS Code 编辑器。
2. **为什么不强行接管任意外部进程标准输入**：追溯向未知 PID 注入管道或 hooks 会在 Windows ConPTY 下引发竞态与权限破坏；采用显式 `ekko wrap` + 写权交还恢复，把可靠性置于黑魔法之上。
3. **待生产阶段实测闭环项**：登录后 Codex 双端（`app-server` + `--remote` TUI）同线程并发同步、Claude 后台 `attach` 与真实 DeepSeek 网关长会话、Gemini 跨终端 `loadSession` 恢复与取消竞态，以及 VS Code 高对比度主题下 Webview 叠层对齐。

## 验收基线

当前已在隔离工作树完成并通过以下全部自动化验证：

```bash
# 1. 原型无损 Markdown 高亮 + 无头 Microsoft Edge 8/8 交互流（0 控制台错误）
# 2. 混合传输探针（.worktree/v3-hybrid-transport）：6/6 pass
node --test extension/test/transport-probe.test.js
# 3. 主题取色与非预览高亮（.worktree/v3-theme-composer）：15/15 pass
node --test extension/test/theme-tokens.test.js extension/test/highlight.test.js
# 4. 批量关闭、全量导出与路由（.worktree/v3-ops-export）：51/51 pass
NODE_PATH="D:/ekko/extension/node_modules" node --test \
  extension/test/exporter.test.js extension/test/room.test.js \
  extension/test/ekko-cli.test.js extension/test/history.test.js \
  extension/test/claims.test.js extension/test/routing.test.js
```
