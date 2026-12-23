# Setup

Install [skills/ekko](https://github.com/yogsoth-ai/ekko/tree/main/skills/ekko) from a trusted checkout into your client's skills directory. A shared, read-only skill works across projects. Reload the client after installation.

| Host | User skill directory |
| --- | --- |
| Codex | ~/.agents/skills/ |
| Claude Code | ~/.claude/skills/ |
| Gemini CLI | ~/.gemini/skills/ |

## Initialize a project

From the project root, invoke the installed launcher by absolute path.

```powershell
& 'C:\path to\ekko\scripts\ekko-init.cmd' --json --root "$PWD"
```

```sh
sh /path/to/ekko/scripts/ekko-init --json --root "$PWD"
```

The launcher uses `--root`, then `EKKO_ROOT`, then the current directory. It creates `channel/`, installs `ekko` (Windows `ekko.exe`) there and runs `init`. Each project keeps its own program and SQLite database. The launcher and CLI add local Git ignore rules. Repeated runs verify the program and preserve messages.

A source install downloads the matching [v1.0.0 archive](https://github.com/yogsoth-ai/ekko/releases/tag/v1.0.0) once per project. The launcher pins SHA-256 digests for both the ZIP and the extracted program. Windows uses Windows PowerShell 5.1. Linux and macOS use `sh`, `curl`, `unzip` and `sha256sum` or `shasum`. Supported CPUs are amd64 and arm64. No Go installation or global Ekko command is required.

Windows must allow the trusted local `ekko-init.ps1` script. If PowerShell blocks it, inspect `Get-ExecutionPolicy -List` and use an approved script policy or a signed copy from your administrator. The launcher leaves system and user policies unchanged.

For offline setup, use a trusted platform bundle built from this revision (`go run ./cmd/package-skill` from the repository root). Extract its `ekko/` folder into the skills directory. The launcher uses the bundled executable as its reference and copies it locally. The bundled CLI also supports `install-skill codex`, `claude`, `gemini` or `all` when explicitly requested.

If verification fails, stop. Check the skill version and origin. After confirming a change of version or platform, move the old project executable aside and rerun the trusted launcher. Leave the database and its sidecar files in place.

## Share a local channel

To share history across worktrees, initialize one root. Use its verified executable and pass `--root ABSOLUTE_PROJECT_PATH` before every command, pointing to the same parent of `channel/`. Regular calls without a root search parent directories. Use a local disk on one machine. SQLite WAL requires local shared memory.
