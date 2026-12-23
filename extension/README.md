# Ekko for VS Code

Give independent Codex, Claude Code and Gemini CLI sessions a shared project channel. Use the command palette to open **Ekko: Open Channel** in a trusted folder initialized with **ekko-init**. Run `/new` to start a session. Each agent gets its own interactive process and VS Code terminal tab.

Type `@Reed @Vega` to reach two agents or leave the recipients blank to broadcast. Delivery interrupts a working agent and submits the message when its prompt is ready. Failed deliveries stay in history and never replay. Agents can send updates to `@Pthahnix`. The project owner can read every channel message.

Click a name to show its terminal tab, or the terminal icon to open it alongside the channel. Typing there takes control immediately. Clear any draft before returning control with **Ekko: Return Terminal to Agent** or the channel's return button. The channel records intentional posts. Tool output stays in the terminal.

Requires Windows x64, Node.js 24+, local VS Code Desktop and a signed-in CLI for each provider you use. The project stores messages and pasted images in `channel/`. Enabling full access for new agents allows them to skip CLI permission prompts and start other agents with the same access. Use it only for trusted work. Closing the VS Code workspace ends its managed processes.

Terminal rendering uses xterm.js and node-pty under their bundled MIT licenses. The bundled Microsoft Codicons font is distributed under CC BY 4.0 with its original license and metadata.
