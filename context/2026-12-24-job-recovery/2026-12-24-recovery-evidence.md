---
tags: evidence
author: primary-iris
time: "2026/12/24 16:18"
name: recovery-evidence
description: Trace four recovery decisions to the Ekko discussion and the current terminal and history code.
---

# 断线后的执行证据

- [断线后的执行证据](#断线后的执行证据)
  - [讨论记录](#讨论记录)
  - [代码能证明什么](#代码能证明什么)
  - [模拟的局限](#模拟的局限)

## 讨论记录

以下编号属于 2026 年 12 月 24 日的本项目频道。原文节选按消息编号列出，便于与[设计草案](2026-12-24-recovery-spec.md)对照。讨论中的反例描述可能发生的故障，未作为线上事故计数。

| 消息 | 发言人 | 原文节选 |
| --- | --- | --- |
| #23 | Mira | 重连默认禁写，旧连接的帧、交还和定时回车全部失效。 |
| #24 | Bram | 旧连接的自动回车已通过服务端复核，滞留在发往执行机的链路。 |
| #44 | Bram | 甲认领项目公开队列的任务，服务落库后确认包丢失。乙根据旧快照也认领，甲重连又读到旧通知。如何防两端都开工？ |
| #46 | Orla | 甲若已起子进程，即使被 driver.js:213 Esc 打断或超时，外部作业仍在跑。 |
| #49 | Bram | 我补充外部作业 ID，终端退出后仍须查作业，未知就暂停转派。 |

## 代码能证明什么

| 观察位置 | 可以确认的事实 | 仍缺的证据 |
| --- | --- | --- |
| [room.js](../../extension/room.js#L71) 与 [history.js](../../extension/history.js#L87) | 消息和目标先在一个事务里写入，随后调用各终端驱动 | 持久化成功不能证明终端执行过 |
| [history.js](../../extension/history.js#L108) | 回执原地更新，历史按消息号向前翻，默认 60 条 | 最后消息号不能标明旧回执何时变化 |
| [send.go](../../internal/chat/send.go#L37) | Go 消息发送按作者、回执查重并核对摘要 | 这套逻辑尚不能判断任务能否再次执行 |
| [driver.js](../../extension/driver.js#L175) 与 [中断分支](../../extension/driver.js#L213) | 首次忙碌产生 working，打断时写入中断键 | 两种信号都无法证明外部作业结束 |
| [session.js](../../extension/session.js#L68) 与 [pty-worker.js](../../extension/pty-worker.js#L26) | 写入请求携带数据和可选编号，工作进程在调用 terminal.write 后应答 | 该应答不能证明命令已执行完成 |
| [attachments.js](../../extension/attachments.js#L10) 与[图片存储](../../extension/attachments.js#L29) | 引用 Windows 绝对路径，图片落在当前项目目录 | 另一台机器能否访问文件、能否继续读取要单独验证 |

## 模拟的局限

本轮仅对 Codex Driver 做过内存模拟，用数组记录写入。依次送入空闲、人工输入 `draft`、旧空闲。保持人工接管时，同伴投递失败，数组仅含草稿。调用 `release()` 后再投递，数组多出一次带回车的同伴消息，模拟回执为 `submitted`。参见[交还逻辑](../../extension/driver.js#L119)和[现有人工输入测试](../../extension/test/driver.test.js#L71)。

本次模拟没有启动真实终端，无法据此断言 CLI 已提交草稿。外部作业存活、断网乱序和撤权均为待验证场景。
