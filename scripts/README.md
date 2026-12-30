# Ekko 会话命令

在 Windows PowerShell 中进入 `D:\ekko\.worktree\agent-messaging\scripts`。需要 Node.js 22+，以及已配置好模型、能从命令行运行的对应 CLI。

## 启动和发送

同一个 PowerShell 窗口就够了。只启动需要的会话，看到 `Ready` 后按名字发消息。

```powershell
.\codex.ps1 -Start Atlas
.\claude.ps1 -Start Nova
.\pi.ps1 -Start Reed

.\codex.ps1 Atlas '用一句话解释命名管道。'
.\codex.ps1 Atlas '把上句话翻译成英文。'
.\claude.ps1 Nova '给一个售票系统起三个名字。'
.\pi.ps1 Reed '写一个两行的测试计划。'
```

用 `|` 把上一个 AI 的完整回复作为下一个 AI 的消息。

```powershell
.\codex.ps1 Atlas '只输出一道心算题，别给答案。' | .\claude.ps1 Nova
.\claude.ps1 Nova '把刚才的题和答案发给下一位，请它验算。' | .\pi.ps1 Reed
```

## 关闭

```powershell
.\codex.ps1 -Stop Atlas
.\claude.ps1 -Stop Nova
.\pi.ps1 -Stop Reed
```

- 每次 `-Start` 启动一个独立后台会话。关掉调用窗口后会话仍可用，请用 `-Stop` 结束。停止后不恢复历史。
- 同一会话按顺序处理消息。卡住时可以在另一个 PowerShell 窗口执行 `-Stop`，等待中的消息会被取消。
- 用同一份脚本、同一种 CLI 和相同的名字定位会话。普通终端里单独打开的 CLI 不会自动接入。
- 消息通过 Windows 命名管道交给常驻进程，再走 Codex App Server、Claude Code 的 Stream JSON 或 Pi RPC。脚本不模拟输入，不需要手动查 ID。
- 这组脚本用于对话。Codex 使用只读沙箱，Claude 和 Pi 禁用工具。模型服务报错时命令返回非零退出码。

## 实测

`.\check.ps1` 启动三个临时会话，分别记住不同的口令，再按 Pi → Codex → Claude → Pi 的顺序转发第一轮回复。每个模型都要同时答对自己的口令和收到的口令。共调用模型六次，使用已配置的模型额度，结束时自动关闭测试会话。
