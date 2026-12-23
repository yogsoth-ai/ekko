# Ekko for VS Code Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for the integrated host and independently verify each delegated component. Steps use checkbox syntax for tracking.

**Goal** Give Pthahnix and every participating AI one project channel with direct control of independent interactive terminal sessions.

**Architecture** A local VS Code extension owns one room per initialized workspace folder. A restricted Webview renders events, a local pipe accepts structured commands from registered agents, and an extension pseudoterminal connects a real CLI process to both manual input and interruptible delivery. Persist messages in extra tables in the existing SQLite file, separate from the legacy public feed. Leave Go CLI compatibility intact.

**Tech Stack** Windows x64, VS Code desktop with Node 24, CommonJS, node:sqlite, node:test, ConPTY, headless xterm, PowerShell and the existing Go project.

**Spec** [32 acceptance cases](../../ekko-vscode-requirements.md)

## Global Constraints

- Work directly on main. Commit each tested change by path. Keep release files local pending explicit publication.
- An independent CLI per managed terminal. No background replay, vendor queues or blind shell submission. Manual typing wins, including during interruption. Explicit user handback after checking drafts.
- UI sees every channel message. Terminals only receive their own deliveries. Keep CLI output out of the Webview. Never pass chat text to a shell. High effort when supported, full access only within a trusted project authorized by its user.
- Host Webview messages are plain JSON. Host sends {type:'state',project,user,agents,messages,icons,fullAccess}, or {type:'error',message}. Each agent has {id,name,cli,icon,state,model,effort}, cli in codex/claude/gemini, state in starting/idle/busy/manual/interrupting/blocked/closing/external. Messages have {id,stamp,author,icon,body,deliveries:[{name,status,reason}]}. Host sends {type:'history',messages} for older records. User is Pthahnix.
- UI issues {type:'ready'}, {type:'history',before}, {type:'say',body}, {type:'new',cli,name,icon,prompt,model}, {type:'edit',id,name,icon}, {type:'term'|'close'|'release',id}, {type:'access'}. No implicit close on hiding a Webview. Keep skills portable within Windows checkout and Release.

## Review Focus

- Mid-interrupt typing cancels all outstanding writes, including delayed return.
- Unknown or duplicate recipients never accidentally broadcast or send twice.
- A dead CLI cannot leave a shell accepting later input.
- A display-name change keeps identity and old receipts, a reused name never inherits mail.
- A second init or project opening preserves history without cross-root control.

---

### Task 1: Identity, storage and addressing

**Files** extension/room.js, extension/history.js, extension/test/room.test.js

- [ ] Start with failing assertions for targeted sends, owner visibility, rename, recipient reuse, old database coexistence, two roots, repeated mentions and duplicate names.
- [ ] Store immutable sender/recipient names and IDs with receipts. Implement Room.dispatch(actor, request), Room.state(), and paged history. Register the terminal before it opens.
- [ ] Run node --test extension/test/room.test.js and commit addressing, persistence and control separately.

### Task 2: Real terminal and manual precedence

**Files** extension/driver.js, extension/terminal.js, extension/launch.js, extension/test/driver.test.js, extension/test/launch.test.js

- [ ] Assert that sending while busy emits just the interrupt before the prompt, typing during interruption cancels submission, a second delivery fails immediately and process exit ends writes. Unknown frames and confirmation prompts refuse submission.
- [ ] Use xterm to inspect live frames per CLI and a PTY to run an executable with argument boundaries. Render only in VS Code terminals. Bind manual key entry to the same process. Change live icons by reattaching the display to that process if necessary.
- [ ] Verify fixture and real PTY output on Windows. Commit separately after the input policy, CLI launch and VS Code bridge pass.

### Task 3: Project channel Webview

**Files** extension/media/chat.js, extension/media/chat.css, extension/view.js, extension/test/view.test.js

- [ ] Exercise text rendering, keyboard selection, user messages, slash commands, agent controls and release of a manual lock with the state contract above. Use the approved prototype in dist as the visual reference.
- [ ] Export render(webview, extensionUri) from view.js. Load only local assets through webview.asWebviewUri, use nonce CSP, textContent and official Codicons. Display all delivery failures and support loading earlier history.
- [ ] Run the focused tests and a browser smoke test. Commit in reviewable increments.

### Task 4: Extension host and agent bridge

**Files** extension/extension.js, extension/bridge.js, skills/ekko-chat/scripts/ekko.cjs, extension/test/bridge.test.js

- [ ] Fail tests for impersonation, closed identities, unknown operations and duplicate project hosts. Confirm project isolation and manual release restricted to owner.
- [ ] Use local IPC for one request and one response. Pass session identity out of band through process environment. Implement new, close, edit, members, icons, say, history and owner-only terminal operations.
- [ ] Test the bridge from an actual Node subprocess and commit, then test activation and commit.

### Task 5: Installation and distribution

**Files** skills/ekko-init, skills/ekko-chat, extension/package.json, extension/package-lock.json, extension/scripts, README.md

- [ ] Exercise a clean installation, second installation, checksum mismatch and actual extension loading in disposable user data.
- [ ] Package native dependencies for Windows x64 with their notices. Produce one local VSIX plus both skills and checksums. Initialize the channel without overwriting v1 state or user-modified files. Document actual limitations and CLI arguments.
- [ ] Run node --test from extension, go test ./... at root, install the VSIX to an isolated profile, inspect the Webview and exercise independent terminals. Commit each verified step and review the whole change.
