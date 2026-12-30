---
tags: evidence
author: primary-iris
time: "2026/12/24 16:22"
name: hot-update-evidence
description: Trace which Ekko state survives panel disposal and which state depends on the extension host.
---

# 热更新的状态归属与证据

- [热更新的状态归属与证据](#热更新的状态归属与证据)
  - [核查范围](#核查范围)
  - [面板和进程](#面板和进程)
  - [发送和回执](#发送和回执)
  - [现有测试边界](#现有测试边界)

## 核查范围

Ember 于频道 #63 报告了初步判断。以下按仓库版本 `9252086` 复核 [总设计的更新与回退](2026-12-24-design.md#更新与回退)。证据来自源码和测试断言，未在活动频道制造断线。

## 面板和进程

| 事件 | 代码路径 | 可推出的结果 |
| --- | --- | --- |
| 状态变更或主题切换 | [刷新](../../extension/extension.js#L26)、[主题监听](../../extension/media/native.js#L26) | 现有页面能接收房间状态，嵌入终端能跟随主题。 |
| 打开或隐藏面板 | [创建与显示](../../extension/extension.js#L40)、[资源引用](../../extension/view.js#L19) | 已有面板只执行 reveal。样式表随 HTML 引入，隐藏时保留上下文。修改磁盘文件不会触发专门的换肤流程。 |
| 关闭频道面板 | [清理面板](../../extension/panel.js#L70)、[解绑](../../extension/panel.js#L9)、[再次打开终端](../../extension/panel.js#L17) | 解除会话监听并恢复原终端尺寸。重接可读当前屏幕快照，快照不能证明断开期间每一帧都可恢复。 |
| 关闭正在使用的原生终端标签 | [标签关闭](../../extension/terminal.js#L52) | 当前绑定会调用 session.dispose。通过更换图标替换旧标签的情形另有保护。 |
| 释放项目或卸载宿主 | [扩展订阅](../../extension/extension.js#L112)、[项目释放](../../extension/extension.js#L52)、[房间释放](../../extension/room.js#L119)、[会话释放](../../extension/session.js#L101)、[工作进程断线](../../extension/pty-worker.js#L7) | 关闭桥接并逐个停止会话。工作进程收到 stop 或 IPC 断开会尝试终止 PTY。当前实现无法保证宿主重载时 CLI 连续运行。 |

## 发送和回执

1. [输入状态](../../extension/media/chat.js#L441)保存草稿和输入历史。[在途请求](../../extension/media/chat.js#L478)只在页面内存中保留原文与发送前最大消息号。[确认逻辑](../../extension/media/chat.js#L529)按作者、正文和更新的消息号比对。两次相同正文缺少可独立核对的请求号。
2. [写入事务](../../extension/history.js#L87)把消息和目标行一起落库。[逐目标更新](../../extension/history.js#L108)会覆盖先前状态。[投递循环](../../extension/room.js#L71)在提交事务之后执行，更新异常只记警告。同一目标只有一行记录，无法据此推算终端收到几次输入。
3. [写入确认](../../extension/driver.js#L182)产生 `submitted`，随后[观察到忙碌](../../extension/driver.js#L175)才产生 `working`。[取消逻辑](../../extension/driver.js#L100)不会把已提交自动改为失败。断线后仅见已提交时，实际执行结果仍未知。

## 现有测试边界

[面板测试](../../extension/test/panel.test.js#L33)覆盖解绑和延迟按键，[Windows 会话测试](../../extension/test/session.test.js#L26)检查 PID、手动接管及回执，[历史测试](../../extension/test/history.test.js#L72)检查重开数据库后的回执。三者分别成立，仍需在一次样式切换中同时观测输入、进程和落库结果。见[试点规格](2026-12-24-hot-update-spec.md)。
