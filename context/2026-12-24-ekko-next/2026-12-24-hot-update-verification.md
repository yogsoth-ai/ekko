---
tags: conclusion
author: Lynx
time: "2026/12/24 16:49"
name: hot-update-verification
description: Record verification evidence for the reversible single-panel palette hot-update pilot across unit, Edge CDP, and real Windows ConPTY runs.
---

# 单面板配色热更新试点验证记录

- [单面板配色热更新试点验证记录](#单面板配色热更新试点验证记录)
  - [结论](#结论)
  - [提交清单](#提交清单)
  - [自动验证证据](#自动验证证据)
    - [故障注入自检](#故障注入自检)
    - [Windows 实测汇总](#windows-实测汇总)
  - [剩余人工核对](#剩余人工核对)

## 结论

依据 [单面板配色热更新规格](2026-12-24-hot-update-spec.md) 与 [单面板配色热更新验证计划](2026-12-24-hot-update-plan.md)，单面板配色切换、乱序防覆盖、3000ms 加载超时、标识与尺寸异常同帧回滚、IME 选词延后、以及真实 ConPTY 进程与回执连续性均已在 Windows 实测通过（40/40 通过，0 跳过）。相关多代理通信边界依据见 [Anthropic 一手证据](2026-12-24-anthropic-primary-evidence.md)。

## 提交清单

| 提交 | 范围 | 覆盖项 |
| --- | --- | --- |
| `2e87f04` | `extension/panel.js`, `extension/test/panel.test.js` | 每面板独立递增请求序号 `setPalette(key)`、仅允许随包键值、销毁与关房后停发 |
| `c75a15c` | `extension/view.js`, `extension/media/chat.css`, `extension/media/accent.css`, `extension/test/view.test.js` | 标记基础表 `--ekko-palette: base`，声明默认禁用的本地 `accent.css` 颜色覆盖表 |
| `1d4146d` | `extension/media/chat.js`, `extension/test/view-browser.cjs` | `swapStylesheet(key, revision)` 乱序淘汰、3000ms 超时、IME 延后、同帧标识/颜色/矩形校验与回退、销毁清理 |
| `9fb0268` | `extension/test/view-browser.cjs` | 保留原有完整 Chromium 回归套件并与新配色/组合输入测试一并运行 |
| `49c236e` | `extension/test/hot-update.cjs` | 真实 Windows ConPTY `Session` + `Room` + SQLite + `attachPanel` 四轮交付连续性测试 |
| `fafd7a2` | `context/2026-12-24-ekko-next/2026-12-24-anthropic-primary-evidence.md` | Anthropic 2026 一手原文、日期、URL 与实测/仿真/推断分界记录 |

## 自动验证证据

### 故障注入自检

在 `extension/test/hot-update.cjs` 的测试替身中临时注入重复写入后运行 `node --test extension/test/hot-update.cjs`：

- SQLite `channel_messages` 仍仅有 1 行（`countMessagesByBody === 1`）。
- 完整提交边界计数断言 `assert.equal(pingSubmissions, 1)` 捕获故障并报 `2 !== 1`。
- 移除故障注入并保留同一检测断言后，全部四轮（不切换、成功、失败、回退）均通过。

### Windows 实测汇总

在 `.worktree/panel-hot-update` 执行：

```bash
NO_COLOR=1 node --test \
  extension/test/hot-update.cjs \
  extension/test/panel.test.js \
  extension/test/view-browser.cjs \
  extension/test/session.test.js \
  extension/test/history.test.js \
  extension/test/view.test.js \
  extension/test/room.test.js
```

结果：40 tests, 40 pass, 0 fail, 0 skipped。其中：

- `latest palette wins`：验证 B 延迟 → C 失败 → B 晚到保持 `base`、3000ms 加载超时、标识不符回滚、`#draft` 尺寸突变回滚、实载 `accent.css` 后主动回退、销毁后晚到回调失效。
- `preserve composed text`：验证 IME 组合期间延后应用（`['base','base','accent']`）且零误发；发送甲后延迟确认、继续输入含附件路径的乙并设反向选区和滚动位置、切换两次配色后确认甲，原 `#draft` 节点身份、焦点、选区方向、文本、滚动位置保持一致且 `sayCount === 1`。
- `palette does not replay input`：在空闲、写入确认前、忙碌、手动接管、两次同文有意发送及丢失确认超时场景下，CLI PID 不变、无多余 resize、输出序号连续无缺重、手动接管期间提交数为 0、丢失确认不自动重投，且通知序列与 `channel_deliveries` 与不切换基线完全一致。

## 剩余人工核对

- 在隔离 VS Code 扩展开发宿主中使用真实系统中文输入法复核[验收条件](2026-12-24-hot-update-spec.md#验收条件)；任一差异即恢复旧配色并停止扩大试点。
