# Ekko Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give independent agents project-scoped names, icons and one-way delivery in VS Code.

**Architecture:** A local extension per window controls live terminals. The CLI identifies the calling terminal, gathers only sibling windows of its workspace and addresses peers by title.

**Tech Stack:** Node.js 22+, CommonJS, VS Code Desktop, npm, node:test, PowerShell on Windows and ps on POSIX.

**Spec:** [Ekko backend design](../specs/2026-12-28-ekko-backend-design.md)

## Global Constraints

- Use the existing Ami approach where it fits. No runtime packages or background broker.
- Install with `npm link`. Use `lxxii-labs.ekko` and preserve other installations.
- The roster suffixes are `codex`, `cc`, `gemini`, `pi`. Use only the caller's workspace, including duplicate windows.
- Keep message policy out of the skills. Run one ten-session round and wait for the owner before optimization.
- Commit each verified change using `type(scope): English description`. Keep test data out of Git and push privately.

## Review Focus

- Duplicate windows and a shell changing directories must keep the same project boundary.
- An old or ambiguous window hint must never select another terminal.
- Case variants and another agent type must not bypass duplicate detection.
- The picker must resolve contributed icons and restore focus on an inactive terminal.
- Simultaneous messages and a shell left after agent exit must never lead to mixed text or shell execution.

---

### Task 1: Workspace transport

**Files:** `package.json`, `.gitignore`, `src/ipc.js`, `src/extension.js`, `tests/ipc.test.js`

**Interfaces:** Produce `workspaceKey(workspace, id) → string`, `listen(endpoint, handle) → disposable`, `windows() → endpoint[]`, `call(endpoint, request) → Promise<result>`. A snapshot has `{pid, title}` rows.

- [x] Write isolation and round-trip tests including `assert.equal(workspaceKey(folder, 'A'), workspaceKey(folder, 'B'))` and `await assert.rejects(call(badKey, {}))`.
- [x] Run `node --test tests/ipc.test.js`. Expected: missing module.
- [x] Activate the extension on startup, publish a private endpoint and provide live terminal snapshots. Use file URIs and separate empty windows. Bound IPC time and size.
- [x] Run `npm test`. Expected: authenticated responses, distinct scopes, clean disposal.
- [x] Commit `feat(extension): expose workspace-scoped terminal endpoints`.

### Task 2: Caller and roster

**Files:** `src/agents.json`, `src/processes.js`, `src/roster.js`, `tests/roster.test.js`

**Interfaces:** Consume Task 1 snapshots. Produce `processes() → Map`, `caller(tree, rows) → row`, `agent(tree, pid) → {pid, type}`, `roster(rows) → row[]` with parsed `name` and `type`, and `recipients(rows, names) → row[]`.

- [x] Test a nested tool shell, absent ancestors, misleading environment hints, unknown suffixes, and `assert.throws(() => recipients(ambiguous, ['BoB']))`. Check launcher mappings for all four harnesses.
- [x] Run `node --test tests/roster.test.js`. Expected: missing module.
- [x] Inspect PID relationships via CIM or ps. Identify native and Node entry points. Parse terminal titles with the JSON table. Require one matching target per address.
- [x] Run `npm test`. Expected: the correct root wins regardless of cwd. Missing or ambiguous callers fail.
- [x] Commit `feat(roster): identify calling terminals and parse agent titles`.

### Task 3: List, rename and icons

**Files:** `bin/ekko.js`, `src/commands.js`, `src/appearance.js`, `src/icons.js`, `src/extension.js`, `package.json`, `tests/commands.test.js`

**Interfaces:** Consume Tasks 1–2. Produce `run(args) → Promise<result>`, `catalog(root, extensions) → string[]`, and extension requests for a rename, icon list and icon edit.

- [x] Test `assert.deepEqual(list, ['Bob (pi)'])`, a case-insensitive cross-type collision with unchanged title and current roster, unknown icons, and contributed font deduplication.
- [x] Run `node --test tests/commands.test.js`. Expected: missing module.
- [x] Implement `--list`, `--name "Sirelia"`, `--icon list` and `--icon "openai"` with JSON lists, automatic suffixes, duplicate errors and serialized VS Code edits. Derive icon order from the installed picker and extension contributions.
- [x] Run `npm test`. Expected: all cases pass. Task 6 verifies visible changes.
- [x] Commit `feat(cli): list sessions and customize the calling terminal`.

### Task 4: One-way delivery

**Files:** `src/commands.js`, `src/extension.js`, `src/send.js`, `tests/send.test.js`

**Interfaces:** Consume Task 2 recipients and Task 3 CLI. Produce `--send "message" --to "Bob" "Rin"` and a per-terminal submit queue.

- [x] Test `assert.deepEqual(deliveries, [])` for a stale shell or missing peer. Check multi-recipient resolution, preserved newlines, control input, overlapping sends, and exit before Enter.
- [x] Run `node --test tests/send.test.js`. Expected: missing module.
- [x] Preflight the batch. Include sender identity and preserve the body. Recheck title and process, paste then submit, and surface partial failures.
- [x] Run `npm test`. Expected: one intact submission per unique live recipient, none to shells.
- [x] Commit `feat(messaging): deliver one-way messages by workspace name`.

### Task 5: Global installation

**Files:** `package.json`, `scripts/install.js`, `scripts/ekko.ps1` if required by legacy argument quoting, `README.md`

**Interfaces:** Consume the extension entry point and executable. Produce the linked command and installed VSIX.

- [x] Check `Get-Command ekko` and `code --list-extensions --show-versions`. Expected: no new Ekko yet.
- [x] Add the npm link hook, package with VSCE and install via `code`. Document commands and operational limits.
- [x] Run `npm link`, `ekko --help`, `code --list-extensions --show-versions` and `npm test`. Expected: four command forms, the current extension version and green tests.
- [x] Commit `build(install): link the CLI and install the desktop extension`.

### Task 6: Desktop verification

**Files:** `tests/desktop.js`, `tests/window.js`, `package.json`

**Interfaces:** Consume all commands through real VS Code terminals in disposable profiles.

- [x] Assert `assert.deepEqual(remoteRoster, localRoster)` for duplicate windows, a different roster elsewhere, an inactive caller changed and focus restored, valid icons and a blocked plain shell. Use local fixtures for delivery.
- [x] Run `npm run test:desktop`. Expected: missing runner until wired.
- [x] Launch isolated windows on two folders. Check real CLI output and terminal state after directory changes and concurrent sends.
- [x] Run `npm run test:desktop` and `npm test`. Expected: no cross-project delivery or mixed messages, both suites pass.
- [x] Commit `test(desktop): exercise terminal controls and cross-window routing`.

### Task 7: Two skills

**Files:** `skills/ekko-register/SKILL.md`, `skills/ekko-messaging/SKILL.md`, each skill's `evals/evals.json`

**Interfaces:** Consume only documented CLI commands. Produce two discoverable skills for Codex and Pi.

- [x] Run skill-creator's `quick_validate.py` on each path. Expected: missing files.
- [x] Write the registration order and preferences, plus one-way delivery and independent replies. Record the exact initial prompt and the collaboration scenarios.
- [x] Run both validators and parse the eval JSON. Expected: valid frontmatter and prompt equality with `执行 ekko-register`.
- [x] Commit each skill independently under `feat(skills)`.

### Task 8: First round

**Files:** ignored `test/` work area, local skill-creator workspaces, `docs/superpowers/reports/2026-12-28-ekko-e2e.md`

**Interfaces:** Consume the installed CLI, both skills and the configured Codex and Pi providers. Produce measured outcomes and local review pages.

- [x] Open ten interactive terminals in the test workspace. Verify five of each harness and exact first prompts. Capture list → name → icon evidence without correcting the skills.
- [x] Assign ten real pieces of a local equipment lending system. Ask for Ekko collaboration, run integration and acceptance tests, and trace actual receipt and replies across harnesses.
- [x] Grade the actual sessions and generate static skill-creator reviews. Expected: per-session evidence and failures distinguished from infrastructure issues. Do not run a baseline or optimization.
- [x] Run `npm test` and inspect the report for private data. Expected: passing backend suite, factual summary only.
- [x] Commit `docs(e2e): record the first ten-session collaboration round`.

## Final verification

Run `npm test`, `npm run test:desktop` and `git status --short`. Expect passing suites and no uncommitted product changes. Review the branch, verify the remote commit after pushing, then report and pause.
