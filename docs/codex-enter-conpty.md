# Windows ConPTY 下 Codex 的粘贴和回车

2026-12-24 在 Windows 10.0.26300、Node v26.15.0、codex-cli 0.180.0、Ekko 2cb5b37 的 Session 上测得。每种组合一次，共 18 次提交和一次换行对照。18 次提交各有一条以预期 Ekko 消息头开头的用户输入到达本地后端。短文本和长文本逐字一致，Ivy 样本只去掉了末尾的一个 LF。三种提交方式都未复现回车变换行，无法据此确定 Ivy 现场原因或证明延迟有益。

从仓库根目录运行 `node extension/test/codex-enter.cjs`。需要 Windows、已安装的 Codex CLI 和 extension 依赖。可追加 `short`、`ivy` 或 `long` 单独运行。记录来自三个按样本并行启动的进程，每个进程按顺序运行各组。每次创建临时用户目录和新 ConPTY，使用合成正文与本地占位密钥。Responses 服务仅监听 127.0.0.1，保持请求打开，不返回模型输出。未使用真实用户配置和在线后端。

- short 为单行中文和 ASCII 混合文本，含发送者头共 74 字符。ivy 按 #229 的正文行长 104、30、54、206、0 构造，包含末尾 LF 和发送者头共 435 字符。long 含 3 行共 1485 字符。
- 通过 Session.write 经过 PTY worker 写入，绕开 Driver.deliver 的策略。终端 110 × 32。Esc 组先等初始请求到达并进入 busy，再发 Esc，看到 idle 后立即写入测试包。
- inline 将 CR 放在括号粘贴结束符之后同写。split0 紧接着单独写 CR。split100 等待 100 ms 再写 CR。inside 将 CR 放在结束符之前，作为只换行的对照。间隔按宿主调用计时取整，无法代表终端实际分包。
- 在写入后约 2 秒读取终端。输入长度取自本地 /v1/responses 最后一条 user 输入的首个 input_text。每次正常提交仅一条满足该消息头和正文检查。附加请求没有该消息头，单列数量。光标按零起点记录。空行指光标停在 probe-end 所在行的下一行且该行为空。对照组显示空行且未收到请求。
- 本实验不回放 Ivy 会话、窗口尺寸变化、人工键入或真实网络时序。历史回执 submitted 仅反映写入确认。没有现场字节流，不能从单次观察推断应补发回车。

| 样本 | 起点 | 写法 | 间隔 ms | 用户输入长度 | 附加请求 | 终端状态 | 光标 x,y | 空行 |
|---|---|---|---:|---:|---:|---|---|---|
| short | 空闲 | inside | 0 | 无 | 0 | blocked | 2, 28 | 是 |
| short | 空闲 | inline | 0 | 74 | 1 | busy | 2, 27 | 否 |
| short | 空闲 | split0 | 0 | 74 | 1 | busy | 2, 27 | 否 |
| short | 空闲 | split100 | 108 | 74 | 1 | busy | 2, 27 | 否 |
| short | Esc 后 | inline | 0 | 74 | 0 | busy | 2, 28 | 否 |
| short | Esc 后 | split0 | 0 | 74 | 0 | busy | 2, 28 | 否 |
| short | Esc 后 | split100 | 109 | 74 | 0 | busy | 2, 28 | 否 |
| ivy | 空闲 | inline | 0 | 434 | 1 | busy | 2, 27 | 否 |
| ivy | 空闲 | split0 | 0 | 434 | 1 | busy | 2, 27 | 否 |
| ivy | 空闲 | split100 | 110 | 434 | 1 | busy | 2, 27 | 否 |
| ivy | Esc 后 | inline | 0 | 434 | 0 | busy | 2, 28 | 否 |
| ivy | Esc 后 | split0 | 0 | 434 | 0 | busy | 2, 28 | 否 |
| ivy | Esc 后 | split100 | 110 | 434 | 0 | busy | 2, 28 | 否 |
| long | 空闲 | inline | 0 | 1485 | 1 | busy | 2, 27 | 否 |
| long | 空闲 | split0 | 0 | 1485 | 1 | busy | 2, 27 | 否 |
| long | 空闲 | split100 | 111 | 1485 | 1 | busy | 2, 27 | 否 |
| long | Esc 后 | inline | 0 | 1485 | 0 | busy | 2, 28 | 否 |
| long | Esc 后 | split0 | 0 | 1485 | 0 | busy | 2, 28 | 否 |
| long | Esc 后 | split100 | 109 | 1485 | 0 | busy | 2, 28 | 否 |
