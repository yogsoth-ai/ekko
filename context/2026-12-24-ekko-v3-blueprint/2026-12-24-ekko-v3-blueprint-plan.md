---
tags: plan
author: tess-discord-architect
time: "2026/12/24 17:32"
name: ekko-v3-blueprint-plan
description: Phased integration and verification plan to merge Ekko v3 prototype findings, theme composer, guarded ops/export, and hybrid transport into the production VS Code extension.
---

# Ekko v3 分阶段整合与落盘计划

- [Ekko v3 分阶段整合与落盘计划](#ekko-v3-分阶段整合与落盘计划)
  - [Goal](#goal)
  - [Architecture](#architecture)
  - [Tech Stack](#tech-stack)
  - [Spec](#spec)
  - [Phase 0：原型评审与红队体检](#phase-0原型评审与红队体检)
  - [Phase 1：合入体验组低风险生产能力](#phase-1合入体验组低风险生产能力)
  - [Phase 2：生产面板接入主题同步与 Discord 三支柱](#phase-2生产面板接入主题同步与-discord-三支柱)
  - [Phase 3：混合控制面与 ekko wrap 渐进上线](#phase-3混合控制面与-ekko-wrap-渐进上线)
  - [Phase 4：端到端回归与热更新打包](#phase-4端到端回归与热更新打包)

## Goal

在 Pthahnix 对 [Ekko v3 交互原型](./prototype.html) 体感打分通过、且 Debug 组将 `integrate/channel-delivery` 合入本地 `main` 之后，按零冲突、可回滚的细粒度阶段，将体验组四条工作树（主题同步非预览 Markdown 输入框、`/close --all` 与全量导出、Discord 三支柱打磨、混合控制面与 `ekko wrap`）分步合入生产扩展并完成全量 Edge E2E 与真机回归。

## Architecture

- **单向分层**：Webview 面板（`extension/media/{chat,highlight,composer-helpers,icon-picker}.js`）仅负责零 `innerHTML` 的 Discord 视图呈现、非预览叠层高亮与键盘交互；宿主层（`extension/{panel,view,theme-tokens,exporter}.js`）负责 VS Code 主题 token 提取、原生编辑器起草、`Ctrl+K` 终端聚焦与导出保存弹窗；房间与路由层（`extension/{room,routing,history}.js`）保持单通道真相源与受保护批量关闭；传输层（`extension/{transport-probe,session,driver}.js`）按 CLI 能力从旧 PTY 刮屏平滑升级为结构化控制面 + `ekko wrap` 单写者租约。
- **隔离合并顺序**：先合入无 UI 依赖的底层能力（`feat/v3-ops-export`、`feat/v3-theme-composer`），再合入面板集成与 Discord 三支柱，最后按特性开关灰度启用混合控制面。

## Tech Stack

- VS Code Extension API（Webview、Terminal、Workspace TextDocument、ColorTheme）
- Node.js 26 内置测试 runner（`node:test`、`node:assert/strict`）
- 无头 Microsoft Edge CDP 端到端测试（`extension/test/view-browser.cjs`）
- 零外部前端框架、零 CDN、严格 CSP 与纯 DOM API

## Spec

- 总规格：[Ekko v3 总体验与混合架构规格](./2026-12-24-ekko-v3-blueprint-spec.md)
- 交互原型：[Ekko v3 可交互原型](./prototype.html)
- 专项规格（各自工作树对应路径）：
  - `feat/v3-hybrid-transport`：`context/2026-12-24-ekko-v3-blueprint/2026-12-24-hybrid-transport-spec.md`
  - `feat/v3-theme-composer`：`context/2026-12-24-ekko-v3-blueprint/2026-12-24-theme-composer-spec.md`
  - `feat/v3-ops-export`：`context/2026-12-24-ekko-v3-blueprint/2026-12-24-ops-export-spec.md`

## Phase 0：原型评审与红队体检

- [x] 在 `.worktree/ekko-v3-blueprint` 交付离线可交互 `prototype.html`（5 套主题、非预览全 Markdown 高亮、`Ctrl+K`、引用回复、灯箱、防噪音折叠、`ekko wrap`、`/close --all`、导出预览）并完成无头 Edge 8/8 自动化验证与真实截图视觉审查。
- [ ] 由 `Lynx` 对 `prototype.html` 与总规格执行独立红队审查（检查键盘死锁、浅色/高对比可读性、XSS/CSP、引用跳转、保护态边界与 5 张微信截图遗漏项），并修复全部确认问题。
- [ ] 提交原型路径与截图清单给 Pthahnix 体感打分，记录任何视觉/键位微调需求。

## Phase 1：合入体验组低风险生产能力

依赖前提：Debug 组（`primary-iris`）将 `integrate/channel-delivery` 合入本地 `main` 后，新建集成工作树 `.worktree/v3-integrate` 从最新 `main` 切出。

- [ ] 合入 `feat/v3-ops-export`（`extension/exporter.js`、`extension/room.js`、`skills/ekko-chat/SKILL.md`、`skills/ekko-chat/scripts/ekko.cjs` 及对应单测），验证 `primary-iris` 的 VT 过滤与路由改动零冲突。
  - 验证：`NO_COLOR=1 COLORTERM= node --test extension/test/exporter.test.js extension/test/room.test.js extension/test/ekko-cli.test.js`
- [ ] 合入 `feat/v3-theme-composer`（`extension/theme-tokens.js`、`extension/media/highlight.js` 及单测）。
  - 验证：`NO_COLOR=1 COLORTERM= node --test extension/test/theme-tokens.test.js extension/test/highlight.test.js`
- [ ] 合入 `feat/v3-hybrid-transport` 探针与文档（`extension/transport-probe.js` 及单测）。
  - 验证：`NO_COLOR=1 COLORTERM= node --test extension/test/transport-probe.test.js`

## Phase 2：生产面板接入主题同步与 Discord 三支柱

修改目标文件：`extension/package.json`、`extension/panel.js`、`extension/view.js`、`extension/media/chat.js`、`extension/media/chat.css`、`extension/test/view.test.js`、`extension/test/view-browser.cjs`。

- [ ] **Stage 2.1（真实主题同步与快捷键）**：在 `extension/panel.js` 接入 `readThemeTokens(vscode)`，监听 `onDidChangeActiveColorTheme` / `workbench.colorTheme` / 扩展变更，向 Webview 下发 `{ type: 'themeTokens', variables }`；在 `extension/package.json` 补齐 `ekko.sendDraft`、`ekko.editDraft`、`ekko.restoreDraft` 命令与快捷键绑定，并在 `extension/media/chat.js` 接入 `renderHighlighted` 实时无损叠层（移除末尾换行补空格 hack）。
- [ ] **Stage 2.2（操作入口接入）**：在 `extension/panel.js` 新增 `case 'export':` 配合 `vscode.window.showSaveDialog` 调用 `room.dispatch('human', { type: 'export', outPath })`；在 `extension/media/chat.js` `/close` 命令补全加入 `--all` 确认流并汇报 `closed / skipped / failed` 摘要。
- [ ] **Stage 2.3（Discord 三支柱落盘）**：在 `extension/media/chat.js` 与 `chat.css` 落地 ① `Ctrl+K` 全键盘快速切换弹窗（切 Agent 原终端 / 搜消息 / 命令）、② 引用回复条（`replyTo` 持久化入 `history.js` + 点击跳转高亮）与本地 PNG 缩略图灯箱、③ Anthropic 式长消息折叠与未读/阻塞置顶条。
- [ ] 每完成一个 Stage 执行细粒度提交并运行 `node --test extension/test/*.test.js` 与 `node extension/test/view-browser.cjs`。

## Phase 3：混合控制面与 ekko wrap 渐进上线

修改目标文件：`extension/session.js`、`extension/driver.js`、`extension/launch.js`、`extension/room.js`、新增 `extension/transport/` 适配器与 `bin/ekko-wrap.cjs`。

- [ ] **Stage 3.1（协议适配器与写锁租约）**：基于 `transport-probe.js` 实现 Codex `app-server`（含 `turn/started` 时序守卫与本机 token 校验）、Claude `stream-json` + `--settings` 临时 hooks、Gemini `--acp` 三条适配器，由 `ekko.transportMode` 开关按成员渐进启用，未支持 CLI 自动保留安全手动终端。
- [ ] **Stage 3.2（外部终端纳管 `ekko wrap`）**：落地 `ekko wrap <cli> -- <args>` CLI 包装器与终端「纳入 Ekko」命令，原样透传用户环境（含 `ANTHROPIC_BASE_URL` / `cc 接 ds`）并严禁追溯注入未注册进程。
- [ ] **Stage 3.3（真机闭环验证）**：在真实登录环境下补验 Codex 双端同线程同步、Claude 后台 `attach` 与真实 DeepSeek 网关长会话、Gemini 拒绝信任与跨进程 `loadSession` 恢复。

## Phase 4：端到端回归与热更新打包

- [ ] 全量单测归零失败：`NO_COLOR=1 COLORTERM= node --test extension/test/*.test.js`
- [ ] 无头 Edge 全套 E2E 归零失败：`node extension/test/view-browser.cjs`
- [ ] 核对安全底线：全仓检查无 `innerHTML` 新增、无 `EKKO_SESSION` 或模型凭据写入频道/日志/导出文件。
- [ ] 由 Pthahnix 最终验收后打包 VSIX 热更新，未经明确指令不推送远端仓库。
