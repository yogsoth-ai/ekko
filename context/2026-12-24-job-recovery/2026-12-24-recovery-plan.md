---
tags: plan
author: primary-iris
time: "2026/12/24 16:18"
name: recovery-plan
description: Specify reproducible checks for claim recovery, stale terminal input and permission changes.
---

# 断线恢复验证计划

- [断线恢复验证计划](#断线恢复验证计划)
  - [全局约束](#全局约束)
  - [审查重点](#审查重点)
  - [认领与转派](#认领与转派)
  - [回放与终端](#回放与终端)
  - [附件访问](#附件访问)

**Goal** 验证同一尝试不会因回包丢失、断线或旧通知再次启动。

**Architecture** 项目服务持久化认领和事件。执行机控制终端写入并核实外部作业，客户端只恢复已授权的视图。

**Tech Stack** Node.js、node:test、node:sqlite、模拟终端与内存调度器。

**Spec** 见[断线后何时可以转派](2026-12-24-recovery-spec.md)。本计划补充[主计划](../2026-12-24-ekko-next/2026-12-24-plan.md)。下列路径为拟议实现和测试位置，所有勾选项均待执行。

## 全局约束

后续获准实施时，按 `superpowers:executing-plans` 逐项验证。文中接口均为提案。

使用两个临时项目和合成数据。各项目都使用任务 T 和消息 1，项目身份取不同值。测试注入可控回调，按指定顺序释放事件。用计数器断言实际启动次数、写入字节数及下载次数。只检查界面文案无法验收。

## 审查重点

重点检查重复请求改变内容、同名项目、作业编号丢失、已发送但迟到的回车、缓存命中后撤权。以下各项先运行新增用例，确认命中预期失败。完成对应改动后复跑同一命令，要求失败数为零。

## 认领与转派

- [ ] 新建 `extension/test/claims.test.js`。让甲乙同时认领 T 的第 7 版，丢弃成功回包。断言第 8 版仅一名负责人，重复请求得到原尝试编号，换内容复用请求号被拒，另一项目仍为第 7 版。
- [ ] 运行 `node --test extension/test/claims.test.js`，记录缺失的认领接口。
- [ ] 在拟建的 `extension/claims.js` 提供 `claim(actor, taskId, expectedVersion, requestId)`，返回版本和尝试编号。由 `extension/room.js` 传入已验证的项目成员，`extension/history.js` 同事务持久化认领、请求结果和事件。
- [ ] 在同一测试中模拟调度器接收后丢失作业编号，依次返回未知、运行中、成功。每一步均断言乙无法认领，启动计数为 1。在这三个时点分别送达同一条旧通知，启动计数仍为 1。另测失败且有部分结果时保持待核实。
- [ ] 在 `extension/claims.js` 提供 `reconcile(attemptId, observation)`。仅接受当前尝试的可信结果。核实旧执行权失效且可重试后开放新版，验证迟到的旧成功回报不覆盖新版。
- [ ] 另测已确认从未启动、旧执行权失效的任务。乙认领新版本后只启动一次。重跑 `node --test extension/test/claims.test.js`，核对各路径的版本和启动计数。

## 回放与终端

- [ ] 在 `extension/test/history.test.js` 写入 61 条后更新首条回执。模拟快照读取期间发生关闭，断言从截止序号补回关闭且每个事件只显示一次，过期游标能恢复，私信不扩散。
- [ ] 在 `extension/test/driver.test.js` 截住已派发的旧回车。人工输入草稿后换代，乱序放行旧回车、空闲帧和新消息。断言自动写入 0 字节，交还后无补发，新投递仅一次。
- [ ] 运行 `node --test extension/test/history.test.js extension/test/driver.test.js`，确认旧回执或旧回车断言失败。
- [ ] 在 `extension/history.js` 增加 `snapshot(actor)` 和 `eventsAfter(actor, seq)`。在 `extension/session.js` 携带连接代次和输入序号，`extension/pty-worker.js` 写入前再次核对。让 `extension/driver.js` 在编辑保护期间拒绝自动输入。
- [ ] 重跑上述两组测试，核对回放时的自动写入计数为零。

## 附件访问

- [ ] 在 `extension/test/attachments.test.js` 建立两台模拟执行机，使用相同文件名和不同内容。断言未分享时无上传，授权后副本摘要一致，损坏副本不可用，另一项目读取被拒。
- [ ] 运行 `node --test extension/test/attachments.test.js`，确认现有本地路径接口无法完成跨机读取。
- [ ] 在 `extension/attachments.js` 定义 `materialize(actor, messageId, attachmentId)`，先核对当前消息权限，再检查受管缓存或取回校验后的本地副本，交付前再次检查权限。
- [ ] 在下载完成与返回路径之间撤权，断言未交付副本。另测撤销成员权限后命中缓存，断言拒绝返回路径且下载计数不增长。重跑 `node --test extension/test/attachments.test.js`，核对全部断言通过。
