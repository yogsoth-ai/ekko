---
tags: plan
author: primary-iris
time: "2026/12/24 16:20"
name: discord-terminal-plan
description: Sequence verifiable implementation tasks for zero-member notes, closing state, composer highlighting, native icon grid, and host input guard.
---

# Discord 式频道、原生终端与宿主保护接管实施计划

- [Discord 式频道、原生终端与宿主保护接管实施计划](#discord-式频道原生终端与宿主保护接管实施计划)
  - [Global Constraints](#global-constraints)
  - [Review Focus](#review-focus)
  - [文件职责映射](#文件职责映射)
  - [实施任务](#实施任务)
    - [Task 1：零成员发言入库（#65）](#task-1零成员发言入库65)
    - [Task 2：关闭状态机与候选过滤（#63）](#task-2关闭状态机与候选过滤63)
    - [Task 3：有状态 VT 协议应答过滤器（#29–#32）](#task-3有状态-vt-协议应答过滤器2932)
    - [Task 4：双层保护与人工接管状态机（#34、#57、#61）](#task-4双层保护与人工接管状态机345761)
    - [Task 5：可配快捷键与非预览代码块语法高亮（#63、#65）](#task-5可配快捷键与非预览代码块语法高亮6365)
    - [Task 6：可视化 Codicon 网格、Discord 消息流与原生终端优先（#33、#65）](#task-6可视化-codicon-网格discord-消息流与原生终端优先3365)
    - [Task 7：常驻项目服务与薄客户端解耦纵切](#task-7常驻项目服务与薄客户端解耦纵切)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver Discord-style channel ergonomics, VS Code native terminal decoupling, zero-member posting, deterministic close handling, and a host-authoritative input-guard / takeover state machine for Ekko.

**Architecture:** Fix local semantics first in the existing Node.js extension modules (`room.js`, `session.js`, `driver.js`, `media/chat.js`, `view.js`) with zero external runtime dependencies, introducing a dedicated stateful VT reply filter and a two-tier `input_guard` / `manual` driver state. Once local reliability passes all unit and browser tests, split process ownership out of `extension.js` into a standalone project daemon (`daemon.js`) that VS Code webviews and `Pseudoterminal` tabs attach to and detach from without killing live CLIs.

**Tech Stack:** Node.js 24+ (`node:test`, `node:sqlite`, `node:net`), VS Code Extension API (`Pseudoterminal`, `WebviewPanel`, `ThemeIcon`), `@lydell/node-pty`, `@xterm/headless`, `@xterm/xterm`, `@vscode/codicons`, vanilla HTML/CSS/JS under strict CSP.

**Spec:** [Discord 式频道、原生终端与宿主保护接管规格](2026-12-24-discord-terminal-spec.md)（证据见[一手证据](2026-12-24-evidence.md)）。

## Global Constraints

- 运行环境：Windows x64 优先验证，Node.js 24+，同时保留 POSIX socket 路径兼容性（`extension/bridge.js:10`）。
- 零外部脚本与严格 CSP：不放宽 `extension/view.js:15` 的 `default-src 'none'` 与随机 `nonce`，所有渲染与高亮不得使用未转义 `innerHTML`。
- 零新增第三方前端框架或重型编辑器依赖：代码块高亮层与图标网格全部以轻量原生模块实现，样式绑定 `--vscode-*` 主题变量。
- 输入法安全：所有按键处理首行拦截 `event.isComposing || event.keyCode === 229`。
- 历史数据兼容：保持 `channel/ekko.db` 既有表结构与 `channel/attachments/` 路径不变。

## Review Focus

以下五类高风险输入/边界容易逃逸常规 happy-path 单测，已分别钉入对应 Task 的专项测试：

1. **跨 chunk 拆包的协议应答与真人键混杂**：同一 chunk 前半段是残留 `OSC 11` 尾字节、后半段紧跟真人字符 `'x'`，以及用户单按物理 `Esc`（孤立 `\x1b`）超时放行（钉入 Task 3）。
2. **弹窗画面晚于按键到达 + 延迟旧帧反扑**：`#34` 启动期 `starting` 状态先收到两次 `\r`，200ms 后才收到 Trust 弹窗文本，再进入 `busy`；以及交还终端后重放交还前的旧 `idle` 帧（钉入 Task 4）。
3. **重连代次竞态与卡死进程二次关闭**：对已处于 `closing` 或 `close_failed` 的会话再次发送 `/close`、`@` 提及或 `say`，以及强杀确认后的成员清理一致性（钉入 Task 2 与 Task 7）。
4. **中文 IME 组合回车、未闭合代码围栏与 XSS 载荷**：输入框与展示区包含 `<img src=x onerror=alert(1)>`、` ```js` 未闭合围栏、超长单行换行同步滚动偏差（钉入 Task 5 与 Task 6）。
5. **零成员场景含无效 `@` 误发**：在线成员为 0 时，人类发 `记录需求` 必须成功入库，而发 `@Ghost 查一下` 必须拒绝报错，防止漏发变静默笔记（钉入 Task 1）。

## 文件职责映射

| 路径 | 职责与改动 |
| --- | --- |
| `extension/room.js` | 放开人类零成员无 `@` 入库；维护 `close_failed` 状态与强制终止路由。 |
| `extension/session.js` | 接入 `VtReplyFilter` 替换单 chunk 正则；显式上报退出超时为 `close_failed` 与结构化日志，新增 `forceKill()`。 |
| `extension/vt-filter.js` | **新建**：有状态字节流过滤器，剥离完整 CSI/OSC/DCS 终端协议应答，孤立 `Esc` 50ms 放行。 |
| `extension/driver.js` | 拆分 `input_guard` 与 `manual`；记录 `inputSeq`、启动菜单无正文回车豁免、交还新鲜度校验与 Agent 确认接管接口。 |
| `extension/media/highlight.js` | **新建**：纯文本围栏代码块词法切分器，输出安全 DOM span 节点，供输入框叠层与消息展示区复用。 |
| `extension/media/icon-picker.js` | **新建**：带搜索与常用置顶组的 Codicon 网格选择器组件。 |
| `extension/view.js`、`extension/media/chat.js`、`extension/media/chat.css` | 接入快捷键模式配置、高亮叠层、图标网格、Discord 紧凑消息流、内联图片预览与 `closing`/`close_failed` 过滤。 |
| `extension/daemon.js`、`extension/client.js`、`extension/extension.js` | **新建/改造**：项目常驻守护进程与薄客户端附着/重连（支持连接代次 `epoch`）。 |

## 实施任务

### Task 1：零成员发言入库（#65）

Files（涉及路径）：

- Modify: `extension/room.js`
- Modify: `extension/media/chat.js`
- Test: `extension/test/room.test.js`

Interfaces（接口契约）：

- Consumes: `History.append(author, body, targets)` (`extension/history.js:87`), `recipients(body, senderId, agents)` (`extension/history.js:11`)
- Produces: `Room.prototype.say(sender, body) -> { id: number, targets: string[] }`（允许 `sender.id === 'human'` 且正文无 `@` 时 `targets` 为 `[]`）

- [ ] **Step 1: Write the failing tests in `extension/test/room.test.js`**

```js
test('human can post a channel note with zero online agents, while unknown @ still fails', t => {
  const { room } = project(t)
  const note = room.dispatch('human', { type: 'say', body: '零成员自言自语需求记录' })
  assert.deepEqual(note.targets, [])
  assert.equal(room.history.page('human').at(-1).body, '零成员自言自语需求记录')
  assert.throws(() => room.dispatch('human', { type: 'say', body: '@Ghost 查一下' }), /unknown recipient/)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="zero online agents" extension/test/room.test.js`
Expected: FAIL with `Error: 当前没有其他在线成员`

- [ ] **Step 3: Implement zero-member human posting in `extension/room.js` and receipt label in `extension/media/chat.js`**

在 `extension/room.js:70` 仅当 `sender.id !== owner.id && !targets.length` 时抛出 `当前没有其他在线成员`；在 `extension/media/chat.js:143` 将无收件人提示改为 `仅记录 · 无在线成员`，并在 `deliveryHint()`（`chat.js:435`）在 `!room?.agents.length` 时提示 `仅记录 · 当前无在线成员`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test extension/test/room.test.js`
Expected: All tests PASS

- [ ] **Step 5: Commit**

```sh
git add extension/room.js extension/media/chat.js extension/test/room.test.js
git commit -m "feat(room): allow human channel notes with zero online agents"
```

### Task 2：关闭状态机与候选过滤（#63）

Files（涉及路径）：

- Modify: `extension/session.js`
- Modify: `extension/room.js`
- Modify: `extension/media/chat.js`
- Test: `extension/test/session.test.js`
- Test: `extension/test/room.test.js`

Interfaces（接口契约）：

- Consumes: `Session.prototype.close()` (`extension/session.js:91`)
- Produces:
  - `Session.prototype.close() -> void`（4000ms 超时不静默强杀，发出 `close-timeout` 事件并将状态置为 `close_failed`）
  - `Session.prototype.forceKill() -> void`（显式强杀并触发 `exit`）
  - `Room.prototype.dispatch(actor, { type: 'close', id, force?: boolean }) -> { ok: true, state: 'closing' | 'killed' }`

- [ ] **Step 1: Write failing tests in `extension/test/room.test.js` and `extension/test/session.test.js`**

断言：

1. 调用 `close` 后，成员立即变为 `state === 'closing'`，再次 `/close` 同一会话返回幂等或拒绝而非重复触发；
2. 4000ms 内未退出时，会话切入 `close_failed` 且保留结构化 `closeError`（含 `elapsedMs`、`lastFrame`），调用 `{ type: 'close', id, force: true }` 后才执行强杀并移除成员；
3. 前端过滤逻辑（抽离纯函数 `selectableAgents(agents, op)`）对 `/close`、`/edit`、`/term`、`@` 全部排除 `closing` 与 `close_failed`。

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test extension/test/room.test.js extension/test/session.test.js`
Expected: FAIL on `close_failed` and `closing` filtering assertions

- [ ] **Step 3: Implement explicit closing timeout, `forceKill()`, and candidate filtering**

更新 `extension/session.js:91-105` 记录关闭起始时间与超时切换 `close_failed`（仅在显式 `forceKill()` 调用 `dispose()`），在 `extension/room.js:109-112` 将同伴关闭保护从 `state === 'manual'` 扩为 `['manual', 'input_guard'].includes(state)` 并支持 `force: true` 与 `closing` 状态广播，在 `extension/media/chat.js:350-356,418-421` 排除 `closing`/`close_failed` 并在成员卡片为 `close_failed` 渲染「重试 / 强制终止」按钮。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test extension/test/room.test.js extension/test/session.test.js`
Expected: All tests PASS

- [ ] **Step 5: Commit**

```sh
git add extension/session.js extension/room.js extension/media/chat.js extension/test/room.test.js extension/test/session.test.js
git commit -m "fix(close): exclude closing sessions from pickers and report close timeouts"
```

### Task 3：有状态 VT 协议应答过滤器（#29–#32）

Files（涉及路径）：

- Create: `extension/vt-filter.js`
- Modify: `extension/session.js`
- Test: `extension/test/session.test.js`

Interfaces（接口契约）：

- Consumes: 无外部依赖
- Produces: `class VtReplyFilter { constructor(onHumanInput: (chunk: string) => void, options?: { escTimeoutMs?: number }); feed(chunk: string): void; flush(): void; dispose(): void }`

- [ ] **Step 1: Write failing tests in `extension/test/session.test.js`**

覆盖：

1. 完整与拆包到达的 `CSI 0 n`、`CSI ?2026;2$y`、`CSI I`/`CSI O`、`CSI 12;34 R`、`CSI ?1;2c`、`DCS >|xterm.js(6.0)\x1b\\`、`OSC 11;rgb:1212/1515/1a1a\x07` 全部零次触发 `onHumanInput`；
2. 跨 chunk 尾部拼接真人字符（例如 `'\x1b[?2026;'` 后接 `'2$yx'`）仅透传 `'x'`；
3. 单独按下物理 `Esc`（孤立 `'\x1b'`）在 50ms 后放行 `'\x1b'` 至 `onHumanInput`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test extension/test/session.test.js`
Expected: FAIL (`Cannot find module '../vt-filter'` or split replies leaked to driver)

- [ ] **Step 3: Implement `VtReplyFilter` in `extension/vt-filter.js` and wire it in `extension/session.js:74-78`**

实现有限状态机（`ground`、`esc`、`csi`、`osc`、`dcs`、`st`），对匹配白名单协议应答的完整序列直接丢弃，非协议序列与超时孤立 `Esc` 原样转发给 `onHumanInput`，替换 `extension/session.js:11,76` 的单 chunk 正则。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test extension/test/session.test.js`
Expected: All tests PASS

- [ ] **Step 5: Commit**

```sh
git add extension/vt-filter.js extension/session.js extension/test/session.test.js
git commit -m "fix(session): replace regex reply check with stateful VT reply filter"
```

### Task 4：双层保护与人工接管状态机（#34、#57、#61）

Files（涉及路径）：

- Modify: `extension/driver.js`
- Modify: `extension/room.js`
- Test: `extension/test/driver.test.js`
- Test: `extension/test/room.test.js`

Interfaces（接口契约）：

- Consumes: `VtReplyFilter`（Task 3），`classify(cli, text, cursor)`、`composer(cli, text)` (`extension/driver.js:29,49`)
- Produces:
  - `Driver.prototype.state` 扩展为 `'starting' | 'idle' | 'busy' | 'input_guard' | 'manual' | 'interrupting' | 'submitting' | 'blocked' | 'closing'`
  - `Driver.prototype.confirmHumanTurn() -> void`（供 Agent 通过 `ekko` 显式上报实收非 `[Ekko · ...]` 真人轮）
  - `Driver.prototype.release(freshFrameSeq?: number) -> void`（绑定末次 `inputSeq`，仅在核实最新空框 `idle` 后解除保护，不沿用旧帧）
  - `Room.prototype.dispatch(actor, { type: 'takeover', active: boolean })`（Agent 自报接管入口）

- [ ] **Step 1: Write failing tests in `extension/test/driver.test.js`**

覆盖 AC6 与 AC7 全部路径：

1. `#34` 先键后画：`frame === 'starting'` 先 `input('\r')` 两次，后收到 `Trust this folder?` / `Bypass Permissions` 文本，再进入 `busy`——期间自动投递写 0 字节，进入 `busy` 后状态不为 `manual`；
2. `#57` 草稿保护：`idle` 下 `input('hello')` 不按 `\r` -> `state === 'input_guard'`，新投递报 `failed('输入框有人工输入')` 且写 0 字节；随后收到空框 `idle` 帧 -> 自动解除回 `idle`，不置 `manual`；
3. 真接管双路径：(a) 识别到非空用户正文（不等于 `lastTask`）+ `input('\r')` -> 画面切 `busy` 后晋升 `manual`；(b) Agent 调用 `confirmHumanTurn()` 晋升 `manual`；
4. 交还防旧帧（Mira `#17` 反例）：`input('x')` 后立即调用 `release()`，若画面尚未在 `inputSeq` 之后刷新到空框 `idle`，下一条投递仍被阻断；
5. 本地斜杠命令/模型卡死：在 `idle` 输入 `/model\r` 后未收到 Agent 上报且无有效 `idle` 空框，保持 `input_guard` 阻断 `\x1b`；
6. 草稿期防误关（Mira `#76` 补正）：`room.test.js` 模拟会话处于 `input_guard` 时同伴发起 `/close`，必须拒绝并保留进程与草稿，且 `session.js:93-98` 不得把 `input_guard` 走 `else return this.dispose()` 强杀。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test extension/test/driver.test.js`
Expected: FAIL on `input_guard` and `#34` startup menu release assertions

- [ ] **Step 3: Implement two-tier guard/takeover state machine in `extension/driver.js` and `takeover` IPC in `extension/room.js`**

将 `driver.input()` 从直接 `this.manual = true` 改为递增 `this.inputSeq`、置 `this.guard = { seq, hadText, beforeFrame }` 并立即取消未提交 `pending`；在 `screen()` 中实现自动解除条件（启动/弹窗无正文键入、或仅草稿清空回最新空框 `idle`）及晋升 `manual` 规则；`release()` 仅解除 `manual` 并要求 `lastIdleSeq > this.inputSeq` 方可解除 `guard`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test extension/test/driver.test.js extension/test/room.test.js`
Expected: All tests PASS

- [ ] **Step 5: Commit**

```sh
git add extension/driver.js extension/room.js extension/test/driver.test.js extension/test/room.test.js
git commit -m "feat(driver): separate host input_guard from confirmed manual takeover"
```

### Task 5：可配快捷键与非预览代码块语法高亮（#63、#65）

Files（涉及路径）：

- Create: `extension/media/highlight.js`
- Modify: `extension/package.json`
- Modify: `extension/extension.js`
- Modify: `extension/panel.js`
- Modify: `extension/view.js`
- Modify: `extension/media/chat.js`
- Modify: `extension/media/chat.css`
- Test: `extension/test/view.test.js`
- Test: `extension/test/view-browser.cjs`

Interfaces（接口契约）：

- Consumes: `vscode.workspace.getConfiguration('ekko.chat').get('sendShortcut', 'ctrlEnter')`
- Produces:
  - `highlightFencedCode(source: string, doc: Document) -> DocumentFragment`（保留全部原文与围栏，仅对围栏代码块着色，绝不输出未转义 HTML）
  - VS Code 配置项 `ekko.chat.sendShortcut`: `'ctrlEnter' | 'enter'`（默认 `'ctrlEnter'`）

- [ ] **Step 1: Write failing tests in `extension/test/view.test.js` and `extension/test/view-browser.cjs`**

断言：

1. `highlightFencedCode` 处理含 `<script>alert(1)</script>` 与未闭合 `` ```js `` 的输入时，生成节点的 `textContent` 与原始字符串严格全等，零 `<script>` DOM 节点；
2. 默认 `ctrlEnter` 模式下，按 `Enter` 插入 `\n` 不发送，按 `Ctrl+Enter` 发送；切换 `enter` 模式后 `Enter` 发送、`Shift+Enter` 换行；
3. 中文 IME（`isComposing: true` 或 `keyCode: 229`）下按 `Enter` 与 `Ctrl+Enter` 均不发送；
4. CSP 测试保持通过（新增 `media/highlight.js` 带同一随机 `nonce`）。

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test extension/test/view.test.js`
Expected: FAIL on missing `highlight.js` / shortcut config assertions

- [ ] **Step 3: Implement `highlight.js`, overlay sync in `chat.js`/`chat.css`, and shortcut config plumbing**

在 `extension/package.json` 声明 `contributes.configuration`（`ekko.chat.sendShortcut`）；在 `view.js` 为 `#draft` 增加透明编辑层与同步滚动的 `<pre id="draftHighlight" aria-hidden="true">`；在 `chat.js:494-507` 读取当前快捷键模式并更新页脚文案。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test extension/test/view.test.js` 与 `node extension/test/view-browser.cjs`
Expected: All tests PASS

- [ ] **Step 5: Commit**

```sh
git add extension/media/highlight.js extension/package.json extension/extension.js extension/panel.js extension/view.js extension/media/chat.js extension/media/chat.css extension/test/view.test.js extension/test/view-browser.cjs
git commit -m "feat(composer): add configurable send shortcut and fenced code highlight overlay"
```

### Task 6：可视化 Codicon 网格、Discord 消息流与原生终端优先（#33、#65）

Files（涉及路径）：

- Create: `extension/media/icon-picker.js`
- Modify: `extension/view.js`
- Modify: `extension/media/chat.js`
- Modify: `extension/media/chat.css`
- Modify: `extension/media/native.js`
- Test: `extension/test/view.test.js`
- Test: `extension/test/view-browser.cjs`

Interfaces（接口契约）：

- Consumes: `highlightFencedCode`（Task 5），`room.icons` (`extension/launch.js:4`)
- Produces: `mountIconPicker(container: HTMLElement, icons: string[], onSelect: (name: string) => void)`

- [ ] **Step 1: Write failing tests in `extension/test/view.test.js` and `extension/test/view-browser.cjs`**

断言：

1. 身份设置弹窗不再依赖 `<datalist>`，而是渲染带搜索框的 Codicon 按钮网格，输入关键词实时过滤并显示对应 `<i class="codicon codicon-*">`；
2. 消息展示区渲染安全 Markdown 代码块高亮、连续同作者消息折叠、以及 `channel/attachments/*.png` 路径内联缩略图（CSP 允许 `img-src ${source}` 本地 webview URI）；
3. 成员回执 `working` 显示为「已开始」而非「处理中」，避免与侧栏实时状态冲突（`#42`）；
4. 点击成员主按钮聚焦 VS Code 原生终端，内嵌终端头部明确标注「速览 · 原生终端」。

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test extension/test/view.test.js`
Expected: FAIL on `<datalist>` removal / `img-src` CSP / receipt label assertions

- [ ] **Step 3: Implement `icon-picker.js`, Discord message stream rendering, and native-first terminal flow**

在 `view.js` 的 CSP 中仅向 `img-src` 开放 `${source}` 并把项目 `channel/attachments` 加入 `localResourceRoots`（仅用于展示只读图片缩略图）；替换 `<datalist>` 为 `icon-picker.js` 网格；升级 `renderMessage()` 支持安全 Markdown 与图片预览；修正 `receipts.working = '已开始'`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test extension/test/view.test.js` 与 `node extension/test/view-browser.cjs`
Expected: All tests PASS

- [ ] **Step 5: Commit**

```sh
git add extension/media/icon-picker.js extension/view.js extension/media/chat.js extension/media/chat.css extension/media/native.js extension/extension.js extension/test/view.test.js extension/test/view-browser.cjs
git commit -m "feat(ui): add searchable codicon grid, discord feed polish, and native-first terminal"
```

### Task 7：常驻项目服务与薄客户端解耦纵切

Files（涉及路径）：

- Create: `extension/daemon.js`
- Create: `extension/client.js`
- Modify: `extension/extension.js`
- Modify: `extension/terminal.js`
- Test: `extension/test/bridge.test.js`
- Test: `extension/test/extension.test.js`

Interfaces（接口契约）：

- Consumes: `Room` (`extension/room.js`), `listen` (`extension/bridge.js`), `Session` (`extension/session.js`)
- Produces:
  - `daemon.js`：独立脱离 VS Code 进程树的每项目常驻进程，支持 `attach(epoch)`、`snapshot(sessionId)`、`events(sinceSeq)`、`detach()` 与显式 `shutdown()`
  - `client.js`：VS Code 扩展薄客户端连接器，负责连接/重连与转发 `Pseudoterminal` 双向流

- [ ] **Step 1: Write failing tests in `extension/test/extension.test.js` and `extension/test/bridge.test.js`**

断言：

1. 启动项目常驻服务并运行 1 个模拟会话后，断开并销毁扩展薄客户端，子进程 PID 保持存活且未收到 `stop`；
2. 新客户端携带递增 `epoch` 重新附着后，拉取到会话列表、增量历史与终端快照，旧 `epoch` 遗留的自动写入与 `release` 请求全部被服务端丢弃（回应 Mira `#25` 反例）；
3. 显式调用 `shutdown()` 后所有受管子进程按关闭状态机退出并清理监听端点。

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test extension/test/bridge.test.js extension/test/extension.test.js`
Expected: FAIL (`Cannot find module '../daemon'`)

- [ ] **Step 3: Implement `daemon.js`, `client.js`, and decouple `extension.js:52-57` dispose path**

将 `Room`、`Session` 与 `bridge.listen()` 托管进独立 detached 子进程 `daemon.js`；扩展侧 `extension.js` 停用时仅 `client.detach()` 而非 `room.dispose()`；所有写入前由服务端单线程队列校验 `epoch`、`inputSeq` 与 `input_guard`/`manual` 权限。

- [ ] **Step 4: Run full extension test suite**

Run: `node --test extension/test/*.test.js`
Expected: All unit tests PASS

- [ ] **Step 5: Commit**

```sh
git add extension/daemon.js extension/client.js extension/extension.js extension/terminal.js extension/test/bridge.test.js extension/test/extension.test.js
git commit -m "feat(daemon): decouple resident project runtime from VS Code window lifecycle"
```
