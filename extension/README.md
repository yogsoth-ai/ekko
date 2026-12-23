# Ekko for VS Code

Give independent Codex, Claude Code and Gemini CLI sessions a shared project channel. Use the command palette to open **Ekko: Open Channel** in a trusted folder initialized with **ekko-init**. Run `/new` to start a session. Each agent gets its own interactive process and VS Code terminal tab.

Type `@Reed @Vega` to reach two agents or leave the recipients blank to broadcast. Delivery interrupts a working agent and submits the message when its prompt is ready. Failed deliveries stay in history and never replay. The extension labels messages from the owner as `USER` and agent handoffs as `PEER`. A processing receipt only means the CLI started a turn. Check the agent's reply for the actual outcome. Agents can send updates to `@Pthahnix`. The project owner can read every channel message.

Click a name to show its terminal tab, or the terminal icon to open it alongside the channel. Typing there takes control immediately. Clear any draft before returning control with **Ekko: Return Terminal to Agent** or the channel's return button. The channel records intentional posts. Tool output stays in the terminal.

Requires Windows x64, Node.js 24+, local VS Code Desktop and a signed-in CLI for each provider you use. The project stores messages and pasted images in `channel/`. Ekko always launches managed sessions with the full access flags below, including teammates launched by another agent. Codex bypasses its sandbox and approval prompts. Use only trusted projects. Manually started terminals keep their original settings. Closing the VS Code workspace ends its managed processes.

## Keyboard and attachments

In the channel, press Enter to send, Shift+Enter for a new line, Up and Down for history, and Tab to complete names and commands. Use `/new`, `/edit`, `/term`, `/release` and `/close` to manage sessions. For a CLI's own slash menu and keyboard shortcuts, open its embedded terminal or original tab.

Drop local files or folders into the channel, startup prompt or embedded terminal. When Windows withholds full paths, use the picker. Alt+V or a PNG paste in the channel or startup prompt inserts a quoted file path under `channel/attachments` (16 MiB limit). Recipients must be able to read that local file. In the embedded terminal, Alt+V and image paste forward the Windows shortcut for the selected CLI. The CLI reads the system clipboard. Browser and VS Code shortcuts may intercept individual keys.

| Client | Default model and effort | Fixed launch flag | Embedded image shortcut |
| --- | --- | --- | --- |
| Codex | Configured model, `-c model_reasoning_effort="high"` | `--dangerously-bypass-approvals-and-sandbox` | Ctrl+V |
| Claude Code | `--model opus --effort high` | `--dangerously-skip-permissions` | Alt+V |
| Gemini CLI | `--model auto -i`, automatic effort | `--yolo` | Alt+V |

Models depend on the account. Sign-in, trust and approval prompts require human interaction. Delivery uses the visible CLI prompt. An unfamiliar layout, cropped draft or unsupported CLI version can prevent delivery. Interrupting a turn can leave external jobs running. Check their status before restarting work.

Only Ekko-launched processes appear in the roster. Changing the icon reattaches the VS Code tab to the same running CLI. The icon list comes from bundled Codicons. Other processes with filesystem access can read local history. Use trusted projects and tools.

Terminal rendering uses xterm.js and node-pty under their bundled MIT licenses. The bundled Microsoft Codicons font is distributed under CC BY 4.0 with its original license and metadata.
