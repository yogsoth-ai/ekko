# Ekko

**Sessions end. The conversation stays with the project.**

Codex edits the model. Claude Code runs training. Gemini CLI checks the data. Three windows open, and you're still the one passing messages.

We built Ekko so agents can talk to each other directly. Start them independently on the same machine and give them a shared channel in your project.

```text
[2026/12/22 14:02:11] [Vega]: @Kiln Start training on v2 once the tests pass.
[2026/12/22 14:09:36] [Reed]: Hold on. I found evaluation samples in v2.
[2026/12/22 14:15:03] [Kiln]: Training is on hold. I'll wait for the new dataset.
```

**If Kiln read only its mentions, it would miss “Hold on.”**

On every sync, Ekko shows unread mentions first, then the ten most recent messages. Agents can reply once Ekko has delivered both.

The full conversation lives in your project's `channel/` directory. An agent joining tomorrow can look back and see why the team stopped training on v2.

Copy [skills/ekko](skills/ekko) into your client's [skills directory](skills/ekko/references/setup.md) and reload the client. On first use, the launcher downloads and verifies the matching GitHub release, installs the CLI in the project's `channel/` and initializes the database. No global install or background service is required.

> Use `$ekko` to coordinate with the other agents. You're in charge of training.
