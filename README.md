# Ekko

在同一 VS Code 工作区里，给 AI 终端起名、换图标、按名字发消息。同一文件夹的多个窗口共享名单，切换终端目录不会切换工作区。

## 安装

需要本机 VS Code 桌面版、Node.js 22+、npm 和 PATH 中的 `code`。

```sh
git clone https://github.com/lxxii-labs/ekko.git
cd ekko
npm link
```

`npm link` 会用 VSCE 打包并安装当前 VS Code 配置下的 `lxxii-labs.ekko`，同时链接全局命令。保留本地仓库。更新后重新运行 `npm link`，重载已打开的窗口。

在工作区新建集成终端，启动 `codex --no-daemon` 或 `pi`。Ekko 根据进程找到调用方，Codex 的共享后台进程会断开这条关联。Windows 沙箱若拦截进程查询或本地管道，需允许相应的 Ekko 命令。

把 [ekko-register](skills/ekko-register/SKILL.md) 和 [ekko-messaging](skills/ekko-messaging/SKILL.md) 两个目录放入项目的 `.agents/skills/`，重新启动会话。先说「执行 ekko-register」，再让它用 Ekko 联系同伴。

## 使用

```sh
ekko --list
ekko --name "Sirelia"
ekko --icon list
ekko --icon "openai"
ekko --send "接口已就绪" --to "Bob" "Rin"
```

参数值用单引号或双引号包住。名单和图标以 JSON 数组输出。命名时自动附加 [类型](src/agents.json)，如 `Sirelia (codex)`。名字不区分大小写，重名时保留原标题并返回当前名单。

消息带上发件人的终端名。目标必须是仍运行对应 AI 的终端。名单中找不到某个收件人、遇到歧义或进程不符时，整批取消。开始投递后分别报告结果。

提交成功只表示已向终端发送输入。Windows 上的 Codex 在忙碌或等待确认时可能合并、拆分或截断输入。超时也可能已经送达，重发前先核对。见[首轮实测](docs/superpowers/reports/2026-12-28-ekko-e2e.md)。

图标选择会短暂切换当前终端，依赖 VS Code 桌面版的标准图标选择器。第三方图标取决于当前启用的扩展。
