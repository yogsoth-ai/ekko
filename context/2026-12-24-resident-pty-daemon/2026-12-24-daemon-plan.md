---
tags: plan
author: Orla
time: "2026/12/24 16:30"
name: daemon-plan
description: Sequence fine-grained, independently verifiable implementation steps for the resident PTY daemon vertical slice.
---

# Resident PTY Daemon Implementation Plan

- [Resident PTY Daemon Implementation Plan](#resident-pty-daemon-implementation-plan)
  - [Goal](#goal)
  - [Architecture](#architecture)
  - [Tech Stack](#tech-stack)
  - [Spec and Evidence Links](#spec-and-evidence-links)
  - [Phase 1: Documentation Baseline](#phase-1-documentation-baseline)
  - [Phase 2: Core Primitives](#phase-2-core-primitives)
  - [Phase 3: Resident Daemon and Persistence Verification](#phase-3-resident-daemon-and-persistence-verification)
  - [Phase 4: Native Attach CLI and Compatibility Integration](#phase-4-native-attach-cli-and-compatibility-integration)

## Goal

Deliver a minimal, end-to-end verified resident project daemon vertical slice where real CLI PTYs outlive VS Code window reloads and SSH disconnects, both VS Code and native terminal clients attach over one project pipe/socket, concurrent resizes cannot corrupt prompt detection, and SQLite task leases fence against live PTY processes.

## Architecture

One detached per-project daemon (`extension/daemon-entry.js` -> `extension/daemon.js`) owns `Room`, `History`, `Session` PTY workers, `ViewportArbiter` (`extension/viewport.js`), and `LeaseStore` (`extension/lease.js`) behind the existing project IPC endpoint (`extension/bridge.js`). The IPC listener multiplexes legacy one-shot `ekko.cjs` JSON calls with persistent NDJSON thin-client streams (`extension/daemon-protocol.js`). Thin clients (`extension/daemon-client.js`, `skills/ekko-chat/scripts/ekko-attach.cjs`, and opt-in `extension/extension.js`) attach and detach without terminating managed PTYs.

## Tech Stack

- Node.js 24+ built-ins (`node:net`, `node:sqlite`, `node:child_process`, `node:test`, `node:assert/strict`)
- `@lydell/node-pty` and `@xterm/headless` + `@xterm/addon-serialize` (existing extension dependencies)
- Git worktree `.worktree/resident-pty-daemon` on branch `feat/resident-pty-daemon`

## Spec and Evidence Links

- Evidence: [Resident PTY Daemon Evidence](2026-12-24-evidence.md)
- Specification: [Resident PTY Daemon Spec](2026-12-24-daemon-spec.md)

## Phase 1: Documentation Baseline

- [x] **Step 1.1: Evidence baseline** — `context/2026-12-24-resident-pty-daemon/2026-12-24-evidence.md`
- [x] **Step 1.2: Architecture spec** — `context/2026-12-24-resident-pty-daemon/2026-12-24-daemon-spec.md`
- [x] **Step 1.3: Implementation plan** — `context/2026-12-24-resident-pty-daemon/2026-12-24-daemon-plan.md`

## Phase 2: Core Primitives

- [x] **Step 2.1: Cross-platform CLI and path resolver**
  - Files: `extension/platform.js`, `extension/test/platform.test.js`
  - Verify: `node --test extension/test/platform.test.js`
  - Commit: `feat(platform): resolve POSIX and Windows CLI paths`
- [x] **Step 2.2: Single-viewport resize arbiter**
  - Files: `extension/viewport.js`, `extension/test/viewport.test.js`
  - Verify: `node --test extension/test/viewport.test.js`
  - Commit: `feat(viewport): enforce single resize owner per PTY`
- [x] **Step 2.3: PTY-PID lease and SQLite CAS store**
  - Files: `extension/lease.js`, `extension/test/lease.test.js`
  - Verify: `node --test extension/test/lease.test.js`
  - Commit: `feat(lease): bind task leases to live PTY PID`
- [x] **Step 2.4: Multiplexed NDJSON stream protocol**
  - Files: `extension/daemon-protocol.js`, `extension/test/daemon-protocol.test.js`
  - Verify: `node --test extension/test/daemon-protocol.test.js`
  - Commit: `feat(daemon): add multiplexed IPC stream protocol`

## Phase 3: Resident Daemon and Persistence Verification

- [x] **Step 3.1: Resident daemon host server**
  - Files: `extension/daemon.js`, `extension/test/daemon.test.js`
  - Verify: `node --test extension/test/daemon.test.js`
  - Commit: `feat(daemon): host resident room and PTY streams`
- [x] **Step 3.2: Detached daemon launcher and thin client**
  - Files: `extension/daemon-entry.js`, `extension/daemon-client.js`, `extension/test/daemon-client.test.js`
  - Verify: `node --test extension/test/daemon-client.test.js`
  - Commit: `feat(daemon): add detached launcher and thin client`
- [x] **Step 3.3: Real-process PTY persistence vertical-slice test**
  - Files: `extension/test/daemon-persistence.test.js`
  - Verify: `node --test extension/test/daemon-persistence.test.js`
  - Commit: `test(daemon): verify PTY survives client disconnect`

## Phase 4: Native Attach CLI and Compatibility Integration

- [x] **Step 4.1: Standalone native terminal attach CLI**
  - Files: `skills/ekko-chat/scripts/ekko-attach.cjs`, `extension/test/attach-cli.test.js`
  - Verify: `node --test extension/test/attach-cli.test.js`
  - Commit: `feat(cli): add native terminal attach client`
- [x] **Step 4.2: Wire cross-platform lookup into `launch.js`**
  - Files: `extension/launch.js`, `extension/test/launch.test.js`
  - Verify: `node --test extension/test/launch.test.js`
  - Commit: `fix(launch): support POSIX executables for Remote`
- [x] **Step 4.3: Stale Unix socket cleanup in `bridge.js`**
  - Files: `extension/bridge.js`, `extension/test/bridge.test.js`
  - Verify: `node --test extension/test/bridge.test.js`
  - Commit: `fix(bridge): clean stale Unix sockets before listen`
- [x] **Step 4.4: Opt-in resident daemon detach mode in `extension.js`**
  - Files: `extension/extension.js`, `extension/test/extension.test.js`
  - Verify: `node --test extension/test/extension.test.js`
  - Commit: `feat(extension): support resident daemon detach mode`
