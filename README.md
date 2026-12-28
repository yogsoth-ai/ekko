# Ekko

在同一 VS Code 工作区里，给 AI 终端起名、换图标、按名字发消息。同一文件夹的多个窗口共享名单，切换终端目录不会切换工作区。

## 安装

需要本机 VS Code 桌面版、Node.js 22+、npm 和 PATH 中的 `code`。

```sh
git clone https://github.com/lxxii-labs/ekko.git
cd ekko
npm link
```

`npm link` 会用 VSCE 打包并安装当前 VS Code 配置下的 `lxxii-labs.ekko`，同时链接全局命令。保留本地仓库。打开工作区后新建集成终端，在其中启动 AI。若 Codex 共用的后台进程使终端无法识别，用 `codex --no-daemon` 启动。

## 使用

```sh
ekko --list
ekko --name "Sirelia"
ekko --icon list
ekko --icon "openai"
ekko --send "接口已就绪" --to "Bob" "Rin"
```

参数值用单引号或双引号包住。名单和图标以 JSON 数组输出。命名时自动附加 [类型](src/agents.json)，如 `Sirelia (codex)`。名字不区分大小写，重名时保留原标题并返回当前名单。

消息带上发件人的终端名。目标必须是仍运行对应 AI 的终端。名单中找不到某个收件人、遇到歧义或进程不符时，整批取消。开始投递后分别报告结果。提交成功只表示已向终端发送输入，是否被处理要看对方的回复。

图标选择会短暂切换当前终端，依赖 VS Code 桌面版的标准图标选择器。第三方图标取决于当前启用的扩展。
