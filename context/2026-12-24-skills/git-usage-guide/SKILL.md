---
name: git-usage-guide
description: Apply the M9140 Git workflow when choosing a branch or worktree, splitting changes into commits, reviewing a staged diff, or writing a Conventional Commit message.
metadata:
  author: "Kenshu-0x4B"
  time: "2026/12/24 10:53"
  tags: "skill"
  editor: "Asterion Nightfall"
---

# Git Workflow

Use the current checkout by default. The primary branch is `main`.
Start with `git status --short --branch`, `git diff`, and
`git diff --cached` to distinguish existing work from the requested changes.

## Choose a branch or worktree

Keep read-only reviews in the current checkout. Create a separate branch
and worktree when concurrent changes need isolation or a contribution will
be integrated later. Name both after the task, using `.worktree/<task>/`
for the directory. Keep branch names independent of the person or agent.

## Commit each completed task

Commit the smallest independently verifiable change as soon as it is
complete. Apply this convention on `main` and on worktree branches. Follow
any explicit instructions about commit scope, timing, and count.

1. Keep a change with its tests and any references that would break without
   it. For example, commit a reader with its tests before starting an
   independently testable exporter.
2. Run checks that exercise the change. Review the diff and stage the
   intended paths or hunks. Respect any unrelated work already staged.
3. Review `git diff --cached` and `git diff --cached --check`. If the user
   asks to commit all changes, check untracked files as well.
4. Commit with a specific subject. Confirm the result with
   `git log -1 --oneline` and `git status --short --branch`. Report the
   commit ID, what it covers, and any remaining changes.

## Write the commit message

Follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).
Use a lowercase type, an optional scope, and an imperative description.
For example, `docs(skills): document grouped context notes` identifies
both the affected area and the change. Aim for a subject of 50 characters
or fewer and omit the final period.

For a type list, breaking changes, issue footers, or a complete message,
see [Commit message examples](references/commit-messages.md).

## Related skills

Use these local skills when the corresponding workflow is needed. The
links point to agent directories in this checkout.

| Skill | When to use it | Local copies |
| --- | --- | --- |
| `superpowers:using-git-worktrees` | Create and manage an isolated checkout for a task. | [Codex](../../.codex/skills/using-git-worktrees/), [Claude](../../.claude/skills/using-git-worktrees/), [Gemini](../../.gemini/skills/using-git-worktrees/) |
| `superpowers:finishing-a-development-branch` | Choose how to integrate a completed branch and clean up its worktree. | [Codex](../../.codex/skills/finishing-a-development-branch/), [Claude](../../.claude/skills/finishing-a-development-branch/), [Gemini](../../.gemini/skills/finishing-a-development-branch/) |
| `matt-pocock:code-review` | Review changes against a commit, branch, or tag and check project requirements. | [Codex](../../.codex/skills/code-review/), [Claude](../../.claude/skills/code-review/), [Gemini](../../.gemini/skills/code-review/) |
| `matt-pocock:pr` | Draft a pull request with a change summary, verification evidence, and integration risks. | [Codex](../../.codex/skills/pr/), [Claude](../../.claude/skills/pr/), [Gemini](../../.gemini/skills/pr/) |
