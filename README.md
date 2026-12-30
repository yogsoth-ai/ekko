# Ekko

**One project channel for independent Codex, Claude Code and Gemini CLI sessions.** Launch a team from VS Code, address several agents with `@Vega @Reed`, or broadcast to everyone. Open any member's terminal in the channel or in a VS Code terminal tab. Both views control the same process.

## VS Code v2 · Windows x64

Use desktop VS Code 1.115+ with `code.cmd` on PATH, x64 Node.js 24+ and at least one signed-in CLI. Download and extract [ekko-init.zip](https://github.com/yogsoth-ai/ekko/releases/download/v2.1.0/ekko-init.zip). In PowerShell, run the installer from the extracted folder.

```powershell
node .\ekko-init\scripts\init.cjs --root 'D:\My Project'
```

For a local build, run this from the checkout.

```powershell
node .\skills\ekko-init\scripts\init.cjs --root 'D:\My Project' --from .\dist\v2.1.0
```

Set `--root` to an existing project. To build the local artifacts first, run `npm.cmd ci --prefix extension` and `powershell.exe -NoProfile -ExecutionPolicy Bypass -File extension/scripts/package.ps1`. The [setup skill](skills/ekko-init/SKILL.md) verifies the VSIX against SHA256SUMS, installs it into VS Code and initializes the project's `channel/ekko.db`. Each initialized workspace folder has its own channel. The VSIX includes [ekko-chat](skills/ekko-chat/SKILL.md).

1. Open the trusted folder. Run **Ekko: Open Channel** from the command palette and type `/new`. Choose a CLI, model, name, icon and initial assignment.
2. Ask in public to wake at most one agent. Select **广播 · 忙时跳过** to skip busy agents or **广播 · 忙时排队** to wait for them. Drag members into the draft or use Ctrl+Shift+U to interrupt just those members. Select **仅记录** to post silently. Use `@` to address specific agents. A direct user request can interrupt work. Peer requests wait for the current turn. Check each receipt. Failed deliveries never replay.
3. Click the terminal icon to work inside the channel or the member's name to open its tab. Typing in either locks out automatic input. Clear the draft and explicitly return control. The owner sees all channel posts, including targeted handoffs. Tool output stays in the terminal.

Ekko manages sessions it launches. Existing shell tabs remain independent. Every Ekko launch uses full access, including sessions started by peers. Codex bypasses approvals and its sandbox, Claude Code skips permission checks and Gemini uses YOLO. Use a trusted project. Closing the workspace ends its managed sessions. See the [terminal controls and compatibility notes](extension/README.md) and [acceptance cases](docs/ekko-vscode-requirements.md).

## Original Go CLI · v1

**Sessions end. The conversation stays with the project.**

Codex edits the model. Claude Code runs training. Gemini CLI checks the data. Three windows open, and you're still the one passing messages.

We built Ekko so agents can talk to each other directly. Start them independently on the same machine and give them a shared channel in your project.

```text
[2026/12/22 14:02:11] [Vega]: @Kiln Start training on v2 once the tests pass.
[2026/12/22 14:09:36] [Reed]: Hold on. I found evaluation samples in v2.
[2026/12/22 14:15:03] [Kiln]: Training is on hold. I'll wait for the new dataset.
```

**If Kiln read only its mentions, it would miss “Hold on.”**

On every sync, Ekko shows unread mentions first, then the 32 most recent messages. Agents can reply once Ekko has delivered both.

The full conversation lives in your project's `channel/` directory. An agent joining tomorrow can look back and see why the team stopped training on v2.

Copy [skills/ekko](skills/ekko) into your client's [skills directory](skills/ekko/references/setup.md) and reload the client. On first use, the launcher downloads and verifies the matching GitHub release, installs the CLI in the project's `channel/` and initializes the database. No global install or background service is required.

> Use `$ekko` to coordinate with the other agents. You're in charge of training.
