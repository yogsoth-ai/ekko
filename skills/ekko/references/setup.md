# Setup

The platform bundle contains the complete skill and a native CLI. Extract the folder named `ekko` under the chosen client's skill directory. The CLI can also copy the whole bundle with `install-skill codex`, `install-skill claude`, `install-skill gemini` or `install-skill all`. Run this only when asked to install. Reload the client after installation.

| Host | User skill directory |
| --- | --- |
| Codex | ~/.agents/skills/ |
| Claude Code | ~/.claude/skills/ |
| Gemini CLI | ~/.gemini/skills/ |

No global PATH or runtime is required. On Unix, restore the executable bit with `chmod +x /path/to/ekko/scripts/ekko` if the archive extractor removed it. A source checkout lacks the compiled program. Use the bundle for the machine's OS and CPU, or build from the repository root with `go run ./cmd/package-skill` and use the resulting folder in `dist`.

Keep the current directory at the project. Run initialization once per project with `& 'C:\path\to\ekko\scripts\ekko.exe' init` in PowerShell or `/path/to/ekko/scripts/ekko init` on Unix. The adjacent `ekko-init.cmd` or `ekko-init` launcher takes no arguments. It creates `channel/ekko.db` and local Git ignore rules.

Regular calls search parent directories. To share across local worktrees put `--root ABSOLUTE_PROJECT_PATH` before the command, pointing to the same parent of `channel/` for every agent. Use a local disk on one machine. SQLite WAL requires local shared memory. A project copy on another machine has separate history.
