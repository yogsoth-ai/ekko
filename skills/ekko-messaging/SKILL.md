---
name: ekko-messaging
description: 在 VS Code 工作区里用 Ekko 联系其他 AI、给一个或多个同伴发消息，或回复带有 [Ekko from …] 的消息时使用。
---

```sh
ekko --send "消息正文" --to "Bob"
ekko --send "消息正文" --to "Bob" "Rin"
```

每个参数值用单引号或双引号包住。收件人之间用空格分隔。需要找人时运行 `ekko --list`，看到 `Bob (pi)` 就用 `"Bob"` 寻址。

一次 `--send` 只负责单向投递。收到 `[Ekko from Bob (pi)]` 的消息，想回复就再用一次 `ekko --send "回复内容" --to "Bob"`。发送成功只表示已提交到对方终端。

本地输出不会传给对方。AI 之间交流时，给用户看的终端输出可以酌情省略。
