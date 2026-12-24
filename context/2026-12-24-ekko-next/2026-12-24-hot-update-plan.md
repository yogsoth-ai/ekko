---
tags: plan
author: primary-iris
time: "2026/12/24 16:22"
name: hot-update-plan
description: Verify a reversible color change under concurrent input, terminal output and delivery acknowledgments.
---

# 单面板配色热更新验证计划

- [单面板配色热更新验证计划](#单面板配色热更新验证计划)
  - [执行范围](#执行范围)
  - [全局约束](#全局约束)
  - [评审重点](#评审重点)
  - [任务一限定目标面板](#任务一限定目标面板)
  - [任务二切换与回退](#任务二切换与回退)
  - [任务三核对真实输入](#任务三核对真实输入)

## 执行范围

**Goal** 在隔离环境证明配色切换和回退不会扰动输入、进程与回执。

**Architecture** 宿主只向选定面板发送配色编号和请求序号。页面从预先声明的本地资源中选表，验证成功后保留上一版。测试从页面、PTY 和存储三处取证。

**Tech Stack** 使用 VS Code Webview、Node.js、node:test、Edge、Windows PTY 与 SQLite。

**Spec** 依据[单面板配色热更新规格](2026-12-24-hot-update-spec.md)细化[总计划的样式试点](2026-12-24-plan.md#单面板样式试点)。实现时按 `superpowers:executing-plans` 逐项执行。以下均待验证。

## 全局约束

仅用隔离宿主、测试数据库及模拟 CLI。在仓库根运行下列命令。保留原 DOM、基础样式与 CSP。只允许随包配色，不加载外部 URI。试点不触发宿主重载。

## 评审重点

- 面板关闭后到达的结果不得作用于新面板。
- 后一次加载失败时，先前的迟到结果不得生效。
- 中文选词期间暂停切换，组合结束不触发发送。
- 甲的确认晚到，乙的草稿和选区应保留。
- 手动接管后不得出现自动回车，回执行数不能替代实际输入计数。

## 任务一限定目标面板

- [ ] 在 `extension/test/panel.test.js` 增加 `palette stays local`。创建两块面板，先对第一块调用 `setPalette('accent')`，断言 `assert.deepEqual(first, [{type:'palette', key:'accent', revision:1}])` 和 `assert.deepEqual(second, [])`。销毁后再调用、传入外部地址均不新增消息。
- [ ] 运行 `node --test extension/test/panel.test.js`，确认新用例因缺少入口失败。
- [ ] 在 `extension/panel.js` 的 `attachPanel` 返回值增加 `setPalette(key)`。接受 `base`、`accent`、`rollback`，每块面板独立递增序号，销毁后停止发送。隔离测试直接调用此入口。
- [ ] 重跑同一命令，确认新旧用例全部通过。独立提交上述两处改动，主题用 `feat(panel): scope palette requests to one view`。

## 任务二切换与回退

- [ ] 在 `extension/test/view-browser.cjs` 增加 `latest palette wins`。用可控的加载回调依次模拟 B 延迟、C 失败、B 晚到，检查 `assert.equal(activeKey, 'base')`。再测 3000 毫秒超时、标识不符、尺寸异常、销毁后回调和成功后主动回退。
- [ ] 增加 `preserve composed text`。触发组合开始、候选加载成功、组合结束，断言 `assert.deepEqual(keys, ['base','base','accent'])`。发送甲后输入含附件路径的乙，延迟甲的确认，核对原输入节点、焦点、选区方向、文本和滚动位置，检查 `assert.equal(sayCount, 1)`。
- [ ] 运行 `node --test extension/test/view-browser.cjs`，确认正常切换断言因页面未处理配色消息失败。
- [ ] 在 `extension/view.js` 保留基础样式，声明 `extension/media/accent.css` 的 Webview URI。新增该文件，只定义配色标识和聊天区强调色。默认版停用覆盖表。
- [ ] 在 `extension/media/chat.js` 增加 `swapStylesheet(key, revision)`，按[切换与回滚](2026-12-24-hot-update-spec.md#切换与回滚)处理失效请求和组合事件。切换前后比较实际强调色及输入区和终端边界，失败恢复旧表。销毁时撤销回调。
- [ ] 重跑浏览器命令，确认全部通过且未跳过。将本任务四个文件独立提交，主题用 `feat(view): switch panel styles safely`。

## 任务三核对真实输入

- [ ] 在 `extension/test/hot-update.cjs` 新建 `palette does not replay input`。复用 `extension/test/session.test.js` 中的模拟 CLI 模式并接入真实 Session、Room 和测试面板。分别运行不切换、成功、失败、回退四轮。在空闲、忙碌、手动接管及写入确认前切换，记录 CLI 的 PID、连续输出序号和输入字节流。按完整提交边界计数，避免把分块当成多次输入。
- [ ] 先在测试替身中故意重复一次提交，运行 `node --test extension/test/hot-update.cjs`，确认即使数据库只有一行，`assert.equal(submissions, 1)` 仍能捕获重复。去掉故障注入，保留检测断言。
- [ ] 对同文两次有意发送分别核对消息号。对手动接管目标检查 `assert.equal(submissions, 0)`。延迟确认后释放，比较通知序列和 `channel_deliveries` 的状态与原因。另测丢失确认，观察到超时后仍不得重发。
- [ ] 运行 `node --test extension/test/hot-update.cjs extension/test/panel.test.js extension/test/view-browser.cjs extension/test/session.test.js extension/test/history.test.js`。要求 Windows 实测无失败、无跳过。独立提交测试文件，主题用 `test(view): verify delivery continuity during palette changes`。
- [ ] 在隔离宿主用真实中文输入法复核[验收条件](2026-12-24-hot-update-spec.md#验收条件)。任一差异即恢复旧配色并停止扩大试点。记录首次差异对应的请求序号、PID、消息号和目标，不记录真实草稿。
