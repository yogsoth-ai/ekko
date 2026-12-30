---
tags: spec
author: Orla
time: "2026/12/24 16:29"
name: daemon-spec
description: Specify a host-local resident PTY daemon, thin-client attach protocol, single-viewport resize arbitration, and PTY-PID lease fencing.
---

# Resident PTY Daemon Spec

- [Resident PTY Daemon Spec](#resident-pty-daemon-spec)
  - [Intent](#intent)
  - [Goals and Non-Goals](#goals-and-non-goals)
  - [Constraints and Boundaries](#constraints-and-boundaries)
  - [Core Mechanisms](#core-mechanisms)
    - [Resident Daemon and Thin Clients](#resident-daemon-and-thin-clients)
    - [Single-Viewport Resize Arbitration](#single-viewport-resize-arbitration)
    - [PTY-PID Lease Fencing](#pty-pid-lease-fencing)
    - [Cross-Platform Launcher and Socket Hygiene](#cross-platform-launcher-and-socket-hygiene)
  - [Design Trade-Offs](#design-trade-offs)
  - [Verification Contract](#verification-contract)

## Intent

Decouple managed agent PTYs from the VS Code Extension Host so agents survive window reloads, Remote-SSH disconnects, and host hot-updates, while allowing both VS Code and native terminal users to attach to the same live CLI process with zero network gateway bloat. Grounded in [Resident PTY Daemon Evidence](2026-12-24-evidence.md).

## Goals and Non-Goals

Goals:

- Host `Room`, `History`, `Session` PTYs, and the local IPC endpoint in one detached per-project daemon process.
- Keep full backward compatibility with existing one-shot `ekko.cjs` JSON requests (`{token, request}\n`) on the same pipe or Unix domain socket.
- Allow multiple thin clients (VS Code Extension Host, native CLI `ekko-attach.cjs`) to attach, detach, and reconnect without killing live PTYs.
- Enforce single-viewport resize ownership so concurrent viewers never corrupt `driver.js` screen classification.
- Bind task claim leases to `(sessionId, ptyPid, version)` with SQLite `BEGIN IMMEDIATE` CAS and `request_id` idempotency, blocking auto-reassignment while a PTY process is still alive.
- Support both Windows (`win32`) and POSIX (`linux`/`darwin`) executable discovery and stale Unix socket cleanup.

Non-Goals:

- No TCP/HTTP/WebSocket network server, remote auth proxy, or multi-host cluster sync (VS Code Remote-SSH already transports workspace extensions).
- No replacement of interactive CLI PTYs with MCP or SDK-only wrappers.
- No Webview composer, icon picker, or receipt UI redesign (owned by peer branches).

## Constraints and Boundaries

- **Single project scope**: One daemon per initialized project root, keyed by `bridge.js` `endpoint(root)`.
- **Client boundary**: Clients hold zero task-claim arbitration state. Clients only generate and reuse `request_id`, forward human I/O and local UI clipboard/drag-drop payloads, and replay read-only snapshots/history on reconnect.
- **No automatic side-effect replay**: Reconnecting to the daemon restores ring-buffer snapshots and history only; it never resends unconfirmed prompts or shell commands.
- **Reversible extension integration**: Existing in-process `Room` behavior remains intact by default; resident daemon attachment is enabled via explicit opt-in (`EKKO_RESIDENT_DAEMON=1`) until full end-to-end migration lands.

## Core Mechanisms

### Resident Daemon and Thin Clients

The daemon runs detached (`detached: true`, `unref()`) via `extension/daemon-entry.js` and listens on the project's local pipe/socket. Every connection is framed as newline-delimited JSON:

- Legacy one-shot mode (`{token, request}`): executed synchronously via `room.dispatch`, responds with `{result}` or `{error}`, and closes the socket immediately — preserving `ekko.cjs` unchanged.
- Persistent client mode (`{type:'hello', clientId, role}`): keeps the socket open for multiplexed `rpc` calls, `subscribe` room state pushes, `attach`/`detach` PTY byte streams (seeded with `session.snapshot()`), `input`, `resize`, and `ping`.
- Socket `close` only detaches that client's stream listeners and viewport claims; PTYs keep running until explicit session `close` or daemon `shutdown`.

### Single-Viewport Resize Arbitration

`extension/viewport.js` tracks active viewers per session ID:

- Each session has at most one resize owner (`ownerId`).
- First attached viewer becomes owner; another viewer takes ownership only on explicit `focus`/`acquire`, or automatically when the current owner detaches.
- `resize(sessionId, viewerId, cols, rows)` forwards dimensions to the PTY only when `viewerId === ownerId` and clamps bounds (`cols: 10..500`, `rows: 3..240`). Non-owner resizes are recorded as viewer metadata without mutating the PTY grid.

### PTY-PID Lease Fencing

`extension/lease.js` stores project task leases in SQLite (`ekko.db` table `task_leases` + `lease_requests`):

- `claim({taskId, expectedVersion, sessionId, ptyPid, requestId})` runs inside `BEGIN IMMEDIATE`.
- Repeating the same `(requestId, sessionId)` with identical digest returns the original claim result (matching `internal/chat/send.go:37`); a different digest with the same `requestId` fails.
- Reassigning an active lease to another session fails with `ERR_PTY_ALIVE` whenever the holder's `ptyPid` is still alive (`isAlive(ptyPid) === true`) or marked `closing`, even if its client UI disconnected. Reassignment succeeds only after explicit `release` or confirmed dead PID (`forceAfterDeadCheck: true` with `!isAlive(holder.ptyPid)`).

### Cross-Platform Launcher and Socket Hygiene

- `extension/platform.js` resolves executables on `win32` (`.exe` + `node.exe`) and POSIX (`cli` + `node`, checking executable bit `fs.constants.X_OK`), and detects native vs remote clipboard support.
- `extension/bridge.js` probes an existing Unix domain socket before listening: if a live server answers, propagate `EADDRINUSE`; if `ECONNREFUSED` or `ENOENT`, unlink the stale `.sock` file and bind cleanly.

## Design Trade-Offs

| Choice | Rejected Alternative | Rationale |
| --- | --- | --- |
| Local per-project daemon + VS Code Remote-SSH | Custom HTTPS/WS gateway server | Eliminates port exposure, TLS/auth maintenance, and duplicate tunneling |
| Single resize owner per PTY | Last-writer-wins resize across all viewers | Prevents competing terminal widths from breaking `driver.js` row-based `classify()` |
| SQLite CAS + OS PID liveness check | TTL-only lease expiry | Prevents split-brain duplicate jobs when a CLI child process outlives a client disconnect or Esc interrupt |
| NDJSON multiplexed on existing pipe | Separate control and stream sockets | Keeps one project endpoint (`EKKO_PIPE`) and zero breaking changes for `ekko.cjs` |

## Verification Contract

1. Unit tests verify POSIX and Windows resolution (`platform.test.js`), single-owner resize arbitration (`viewport.test.js`), SQLite CAS + idempotent retry + live-PID fencing (`lease.test.js`), and NDJSON protocol framing (`daemon-protocol.test.js`).
2. Real-process persistence test (`daemon-persistence.test.js`) launches a detached daemon with a real ConPTY child, abruptly destroys Client A, proves daemon and PTY PIDs survive, reconnects Client B to recover snapshot/live stream/DB history, verifies legacy one-shot `ekko.cjs` IPC, and shuts down cleanly.
3. Native CLI attach test (`attach-cli.test.js`) verifies listing and attaching from a standalone Node CLI without VS Code.

Execution steps and verification checkboxes are tracked in [Resident PTY Daemon Plan](2026-12-24-daemon-plan.md).
