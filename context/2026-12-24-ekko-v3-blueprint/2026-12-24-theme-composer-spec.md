---
tags: spec
author: primary-iris
time: "2026/12/24 17:12"
name: theme-composer-spec
description: Define theme-aware source highlighting, configurable send keys and native editor drafting for Ekko.
---

# Ekko 主题与输入框方案 A

- [Ekko 主题与输入框方案 A](#ekko-主题与输入框方案-a)
  - [主题取色](#主题取色)
  - [原文高亮](#原文高亮)
  - [自定义快捷键](#自定义快捷键)
  - [原生编辑器起草](#原生编辑器起草)
  - [验收](#验收)

## 主题取色

扩展宿主调用 [readThemeTokens](../../extension/theme-tokens.js) 并等待 Promise。它按 `workbench.colorTheme` 匹配 `extensions.all` 中的主题贡献，优先匹配 id，兼容本地化 label。读取扩展目录内的 JSON 或 JSONC，逐文件解析相对 `include`，最多 32 层，遇到循环、越界或损坏的基底时保留已读子主题。

按父到子的顺序合并 `tokenColors`。同一选择器的后置前景色覆盖前值。仅有字体样式的规则保留继承色。每类取一个前景色，优先采用 Markdown 专用或通用作用域，其次取可用子作用域。返回对象的键为 `--ekko-hl-` 加下表后缀，对应 `.hl-` 同名类。值限定为 3、4、6 或 8 位十六进制颜色。

| 后缀 | 首选作用域 | 主题缺色时建议使用的 CSS 变量 |
| --- | --- | --- |
| heading | markup.heading | `--vscode-textLink-foreground` |
| bold | markup.bold | `--vscode-editor-foreground` |
| italic | markup.italic | `--vscode-editor-foreground` |
| raw | markup.inline.raw | `--vscode-textPreformat-foreground` |
| quote | markup.quote | `--vscode-descriptionForeground` |
| list | markup.list | `--vscode-textLink-foreground` |
| link | markup.link | `--vscode-textLink-foreground` |
| keyword | keyword | `--vscode-symbolIcon-keywordForeground` |
| string | string | `--vscode-symbolIcon-stringForeground` |
| comment | comment | `--vscode-descriptionForeground` |
| number | constant.numeric | `--vscode-symbolIcon-numberForeground` |

缺失的键省略。远程宿主无法读取本地主题、仅提供旧式 plist、无匹配主题时返回空表。颜色来自主题文件，未合并用户的 `editor.tokenColorCustomizations` 和语义令牌。每类单色只能近似多语言的 TextMate 上下文。

面板接入由集成方完成。普通与驻留两条路径均在 Webview `ready` 时发送 `{ type: 'themeTokens', variables }`，监听 `onDidChangeActiveColorTheme`、`workbench.colorTheme` 配置变化和扩展列表变化。以递增版本丢弃晚到的读取结果，面板销毁时释放监听。Webview 只遍历表中的固定键，逐一校验颜色，用根元素 `style.setProperty` 更新，缺失时 `removeProperty` 清走旧值。保留现有 CSP，禁止拼接样式文本或注入脚本。

```css
.hl-heading { color: var(--ekko-hl-heading, var(--vscode-textLink-foreground, inherit)); }
.hl-raw { color: var(--ekko-hl-raw, var(--vscode-textPreformat-foreground, inherit)); }
.hl-fence, .hl-rule, .hl-table { color: var(--ekko-hl-comment, var(--vscode-descriptionForeground, inherit)); }
.hl-strike { text-decoration: line-through; }
```

## 原文高亮

[renderHighlighted](../../extension/media/highlight.js) 接收 `source, doc, options`，返回 DocumentFragment。输入层只创建 span 与文本节点。保留 Markdown 标记、空白和换行，链接与图片只着色，HTML 按字面显示。消息流可通过 `options.renderText(parent, text)` 给普通文本添加提及标记，回调必须完整追加原文。代码和链接跳过该回调。

- 支持 ATX 与 Setext 标题、引用、列表和任务框、分隔线、缩进代码、表格分隔符、嵌套强调、删除线、行内代码、链接和图片。行内匹配以单行为界，复杂跨行结构保留原文。
- 反引号与波浪线围栏按字符和长度闭合，支持引用内围栏和未闭合草稿。JS 与 TS、Python、Go、Shell、JSON 和 diff 使用轻量词法规则，其余语言采用通用规则。
- [输入层](../../extension/media/chat.js) 直接传入 `draft.value`，移除现有末尾换行补空格逻辑。空行高度可由 CSS 伪元素维持。镜像层设置 `aria-hidden`，两层同步字体、行高、制表宽度、折行、可用宽度与滚动位置。仅改颜色和装饰，避免字重影响光标定位。
- 发送、历史和复制以 textarea 原值为准。高亮失败时恢复可见的原生输入文字。切换主题只改变量，保留选区、滚动、草稿和输入法组合状态。

## 自定义快捷键

以下为后续接入 [package.json](../../extension/package.json) 的增量，将条目合并进已有 `contributes`。主机注册命令，用户在 VS Code 键盘快捷方式中按命令名重绑。`ekko.composerReady` 只在活动频道的输入框聚焦、候选框关闭、未组合输入且没有待确认发送时成立。失焦、切换频道或销毁时清除该上下文。

```json
{
  "contributes": {
    "commands": [
      { "command": "ekko.sendDraft", "title": "Ekko: Send Draft" },
      { "command": "ekko.editDraft", "title": "Ekko: Edit Draft in Editor" },
      { "command": "ekko.restoreDraft", "title": "Ekko: Return Draft to Channel" }
    ],
    "keybindings": [
      {
        "command": "ekko.sendDraft",
        "key": "ctrl+enter",
        "mac": "cmd+enter",
        "when": "activeWebviewPanelId == 'ekko.channel' && ekko.composerReady && ekko.useHostSendKey"
      },
      {
        "command": "ekko.editDraft",
        "key": "ctrl+alt+m",
        "mac": "cmd+alt+m",
        "when": "activeWebviewPanelId == 'ekko.channel' && ekko.composerReady"
      },
      {
        "command": "ekko.restoreDraft",
        "key": "ctrl+alt+enter",
        "mac": "cmd+alt+enter",
        "when": "editorTextFocus && ekko.draftEditorActive"
      }
    ]
  }
}
```

沿用[本地按键逻辑](../../extension/media/composer-helpers.js)的 Ctrl 或 Cmd 加 Enter 发送、Enter 换行，以及 Enter 发送、Shift 加 Enter 换行两种模式。用户启用宿主快捷键模式后设置 `ekko.useHostSendKey`，停用本地发送匹配，让 Enter 默认换行。候选选择和输入法优先。宿主仅向活动面板发出发送请求，Webview 再核对焦点、组合状态、草稿版本和待确认状态，复用提交入口，避免重复发送。发送按钮始终可用作快捷键兜底。

## 原生编辑器起草

1. 点击“在编辑器起草”或执行 `ekko.editDraft`。按频道保存草稿版本、选区及原文，通过 `workspace.openTextDocument({ language: 'markdown', content })` 与 `window.showTextDocument` 打开未命名文档，交给 VS Code 原生编辑器处理长文、语法与输入法。
2. 以文档 URI 绑定来源面板和草稿版本，仅当对应文档处于活动状态时设置 `ekko.draftEditorActive`。切换普通文件时清除。起草过程中保留频道原稿。
3. 执行 `ekko.restoreDraft` 时读取已绑定文档的 `getText()`，将文字回填来源输入框并恢复焦点。若频道已有新改动，须先确认替换。来源面板关闭时保留文档，允许手动复制。关闭文档时清除绑定。
4. 回填后由用户在频道检查收件人并明确发送。取消、保存或关闭编辑器都不会触发投递。

## 验收

在仓库根目录运行 `node --test extension/test/theme-tokens.test.js extension/test/highlight.test.js`。用[主题测试](../../extension/test/theme-tokens.test.js)验证继承与容错，用[高亮测试](../../extension/test/highlight.test.js)核对节点类型、原文、边输入边高亮及提及边界。

集成后在普通面板和驻留面板分别切换深色、浅色和高对比度主题，确认缺色清理与草稿保留。用末尾换行、中文输入法、候选框、长文滚动、快捷键重绑和多频道回填冲突检查光标与投递。每次明确发送只产生一条消息。
