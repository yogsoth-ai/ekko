# Ekko

通过原生会话 ID 向 Codex、Claude Code 和 Pi 发消息。需要 Windows、Node.js 22+ 和已配置好的对应 CLI。

## 用法

在 PowerShell 里启动一个会话。`--start` 只输出 UUID，直接存进变量即可。

```powershell
$id = ekko --start cc
ekko --send '你好' --to $id
ekko --close $id
```

可以在同一条命令里启动多种 Agent。下面的命令按顺序返回两个 Codex、一个 Claude Code 和三个 Pi 的 ID，每行一个。

```powershell
$ids = @(ekko --start codex:2 cc pi:3)
$ids
ekko --send '只回复 OK' --to $ids[0]
ekko --send '你擅长什么？' --to @ids
ekko --close @ids
```

- 类型只接受 `codex`、`cc`、`pi`。数量是正整数，省略时为 1，`cc:2` 和 `cc: 2` 都可以。中途启动失败会关闭本批新开的会话。
- 发送和关闭都可以直接填写完整 ID。一次指定多个 ID 时用空格分隔，重复 ID 只处理一次。群发回复按到达顺序显示，附带对应 ID。任何目标失败时命令返回非零退出码。
- 同一 Windows 用户在其他终端和目录也能用 ID 访问这些会话。会话在启动目录后台运行，直到 `--close`。关闭会取消排队请求并丢弃上下文。Ekko 只管理自己启动的会话。

## ID 从哪里来

| 启动参数 | 原生协议 | ID 来源 |
| --- | --- | --- |
| `codex` | Codex App Server | `thread/start` 返回的 `thread.id` |
| `cc` | Claude Code Stream JSON | 通过 `--session-id` 指定 UUID，收到回复时核对 `session_id` |
| `pi` | Pi RPC | `get_state` 返回的 `sessionId` |

Ekko 根据当前用户和 UUID 直接计算 Windows 命名管道地址，无需注册表、名称或持久化信箱。Codex 使用只读沙箱，Claude Code 和 Pi 禁用工具。

## 安装和验证

在源码目录运行 `npm run setup`，安装或更新全局命令。安装的是独立副本，包含 Windows PowerShell 兼容入口。卸载用 `npm uninstall -g @yogsoth-ai/ekko`。

`npm test` 使用本地回显程序，不调用模型。`npm run check:live` 通过已安装的命令启动三种 CLI，验证独立上下文并关闭测试会话，会消耗六次模型调用额度。
