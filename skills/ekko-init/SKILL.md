---
name: ekko-init
description: Install Ekko for VS Code on Windows x64 and initialize one project channel. Run only when the user explicitly requests setup or reinitialization.
disable-model-invocation: true
---

Run this skill once per project on the Windows machine running desktop VS Code. Use the trusted copy of this skill from the Ekko release or checkout. Resolve its directory and the intended existing project directory to absolute paths. In a multi-root workspace, use only the requested folder.

Requires x64 Node.js 24 or later with `node:sqlite` and desktop VS Code 1.115 or later for Windows x64, with its `bin\code.cmd` on PATH. No npm install or Go build is needed.

From PowerShell, replace both sample paths before running the command.

```powershell
node 'C:\Skills\ekko-init\scripts\init.cjs' --root 'D:\My Project'
```

The script downloads `SHA256SUMS` and `ekko-win32-x64.vsix` from [v2.1.0](https://github.com/yogsoth-ai/ekko/releases/tag/v2.1.0), verifies the VSIX, installs it with the VS Code CLI and checks the installed version. For offline setup, append `--from 'D:\Release'` pointing to a trusted folder containing both files from the same release. For an isolated test, set both `EKKO_USER_DATA_DIR` and `EKKO_EXTENSIONS_DIR` to disposable absolute paths for this process.

Report any nonzero exit with the exact error. Preserve existing databases, journal files and ignore rules. A successful run creates or reuses `channel/ekko.db` and adds database ignore rules to `channel/.gitignore`. Report the project path and which of `codex`, `claude` and `gemini` are missing from PATH. The check covers executable discovery only. Each CLI needs its own sign-in before use.

Open the same trusted folder in VS Code and run **Ekko: Open Channel**. If an existing window has not picked up the extension, run **Developer: Reload Window** first. The VSIX includes `ekko-chat` for managed agents. All managed sessions start with full access, including peers launched by agents. Codex bypasses approvals and its sandbox, Claude Code skips permission checks and Gemini uses YOLO. Stop after setup unless the user also requested a session.
