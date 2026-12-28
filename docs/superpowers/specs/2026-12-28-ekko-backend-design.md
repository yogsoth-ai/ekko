# Ekko backend design

[Original brief](../prompts/2026-12-28-ekko-backend-prompt.md)

Independent AI sessions in VS Code need a shared project address book and a way to put a message into a peer's running session. The owner installs Ekko once, asks a session to register, and can work across duplicate windows without reaching a different project.

## Approaches

Ami uses one endpoint per window. Keeping the window as the boundary would split a duplicated project. Routing by shell working directory would change projects after a `cd`. Use Ami's local transport and native terminal controls, with the owning VS Code workspace as the routing boundary. This needs no background broker, account or durable registration.

## Installation and scope

- Support local VS Code Desktop, Node.js 22+, npm and the `code` CLI. From a clone, `npm link` links the global `ekko` command and installs `lxxii-labs.ekko` in the selected VS Code profile. Leave Ami and the older `yogsoth-ai.ekko` alone. Push to the private Git remote. No package publication.
- Each extension host exposes a random authenticated local pipe or Unix socket. Store endpoint metadata in a user-private directory outside the repository. A single folder uses its canonical absolute path, with Windows case folding. A saved multi-root workspace uses its workspace file. A window without an identifiable project stays private.
- Identify the originating integrated terminal by process ancestry and the extension's window hint. Resolve the current workspace from its owner. Ignore dead endpoints and fail on ambiguity. Never guess from the active tab or a global list. A shared Codex daemon can sever ancestry. Use `codex --no-daemon` for deterministic attribution when needed.
- Only windows with the same workspace key contribute titles or receive requests for a named peer. Terminal edits affect only the caller. Recheck the live terminal before editing or submitting. Serialize operations that share a native picker or a recipient. No distributed rename lock is required.

## Commands

Use shell-quoted strings for every value except the literal `list`. Shells remove quotation marks before handing over arguments. Validate argument counts and values at that boundary. Preserve spaces, punctuation, quotes and Unicode message text.

| Invocation | Behavior |
| --- | --- |
| `ekko --list` | Print a JSON array of full terminal titles matching `<name> (<agent type>)`, including an empty array when none qualify. Load `codex`, `cc`, `gemini`, `pi` from JSON. |
| `ekko --name "Sirelia"` | Infer the caller's harness, append the type, and rename through VS Code. Check the same roster first. On a case-insensitive name collision across types, leave the terminal alone, print the roster, report the duplicate and exit nonzero. |
| `ekko --icon list` | Print the JSON array of selectable icon IDs for this VS Code installation, including contributed icon fonts. |
| `ekko --icon "openai"` | Validate the ID and use the native terminal icon picker. Return an error on unsupported builds or failed edits. |
| `ekko --send "message" --to "Bob" "Rin"` | Resolve each bare name in the workspace, deduplicate, and preflight all recipients. Reject missing or ambiguous targets and stale shells. Report submission or a per-target failure. |

A registered sender's title travels with the message so a peer can address a reply. Keep the body intact, normalize CRLF, and use bracketed paste with a separate submit. Block unsafe terminal control sequences. A successful send means terminal submission. Only a peer's response establishes that it read the message. Ekko supplies no inbox, message categories or rules about work.

## Skills

`ekko-register` teaches list, name, icon in that order. Respect requested names and icons and manual icon choices. Otherwise choose a fresh English or romanized name, with digits and symbols allowed. Prefer `openai`, `claude`, `google-gemini` and the Pi provider icon. GitLens calls the latter `gitlens-provider-pi` on this machine. If the preferred icon is absent, choose an available one.

`ekko-messaging` teaches delivery by name to one or more peers. Each reply is a fresh send. Output in the local terminal stays local and can be omitted at the agent's discretion. Leave content, timing and collaboration choices to the participants.

## Evidence and stopping condition

1. Use unit tests plus real desktop windows to cover scope, filtering, duplicate checks, icon selection and safe delivery. Include two windows on one folder, a different folder and ordinary shells.
2. Open `D:\lxxii-labs\ekko\test` as a separate workspace. Isolate project skills, history and test artifacts from the development tree. Start five independent Codex and five Pi interactive sessions with the user's configured model. The entire initial prompt is `执行 ekko-register` for each. Grade actual list → name → icon calls and observed results separately per terminal.
3. Give the same ten sessions real responsibilities in a working management application. Ask them to use `ekko-messaging`. Check peer receipt, return paths, participation, integrated functionality and tests. Keep private logs, provider configuration and generated application files out of the backend push.
4. Record the first round and skill-creator review artifacts. Stop before optimizations, comparison runs or a second round. The owner decides about ablation after seeing evidence.
