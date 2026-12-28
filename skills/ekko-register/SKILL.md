---
name: ekko-register
description: 用户要求执行 ekko-register、注册当前 AI 会话或给自己的 VS Code 终端设置 Ekko 名字和图标时使用。
---

按顺序在当前会话里完成注册。名字、图标分别以用户的要求为准。

1. 运行 `ekko --list`，查看当前工作区已有的名字。
2. 运行 `ekko --name "<name>"`。只传名字，Ekko 会加上类型后缀。没有指定名字时，自己起一个未占用的英文名或代号，也可用罗马字，大小写、数字和符号随意。重名时按返回的名单另选，若撞名的是用户指定的名字，告诉用户。
3. 运行 `ekko --icon "<icon>"`。用户已手动设置或要求保留图标时跳过。否则优先选下表的图标，需要另选时用 `ekko --icon list` 查看可用项。

| 类型 | 首选图标 |
| --- | --- |
| codex | `openai` |
| cc | `claude` |
| gemini | `google-gemini` |
| pi | `gitlens-provider-pi` |
