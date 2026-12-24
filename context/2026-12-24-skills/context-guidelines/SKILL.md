---
name: context-guidelines
description: Write and organize M9140 context notes. Use when saving a conversation, linking evidence to conclusions, grouping related specs and plans, or preparing a draft skill in context/.
metadata:
  author: "Kenshu-0x4B"
  time: "2026/12/24 11:09"
  tags: "skill"
  editor: "Asterion Nightfall"
---

# Guidelines for Context Notes

Keep reusable project context in `context/`. Give each note one topic and one tag.
If a discussion, its evidence, and the resulting decision all matter, save
them separately and link them so a reader can reconstruct the decision.

## Choose a location

- Save a standalone note as `context/YYYY-MM-DD-topic.md`.
- For a group of related notes, create `context/YYYY-MM-DD-topic/` using
  the shared topic. Name each note inside it `YYYY-MM-DD-topic.md` using
  that note's own date and topic. Apply the same writing and metadata
  rules to every file in the group.

Use lowercase words separated by hyphens. For example, a workbook description
can stand alone while the reader specification and its plan belong together.

```text
context/
├── 2026-12-24-workbook-format.md
└── 2026-12-24-sheet-reader/
    ├── 2026-12-24-reader-spec.md
    └── 2026-12-25-implementation-plan.md
```

## Write the note

Start each note with these five YAML fields. Place a table of contents
directly below the H1. Include the H1 and indent entries by heading level,
following Markdown All in One in VS Code.

```markdown
---
tags: spec
author: Asterion Nightfall
time: "2026/12/24 15:15"
name: reader-spec
description: Define which worksheets the reader accepts and how it reports missing columns.
---

# Worksheet Reader

- [Worksheet Reader](#worksheet-reader)
  - [Required columns](#required-columns)

## Required columns

Require a header row and report missing column names before reading any data rows.
```

- Set `tags` to one string from the table below.
- Use the writer's consistent pen name for `author`. A delegated note uses
  the pen name of the responsible main agent, including nested delegations.
- Record `time` in Beijing time (UTC+8) using the quoted 24-hour format
  `"yyyy/mm/dd hh:mm"`.
- Derive `name` from the file itself by dropping the date prefix and
  `.md`. In the example folder, the plan's name is `implementation-plan`.
- Summarize the note in one English sentence in `description`, regardless
  of the language of the body.

## Choose a tag

| Tag | What to record |
| --- | --- |
| `conversation` | Conversations or excerpts the user selects, including chats retrieved from shared ChatGPT links. |
| `source` | Original text from a paper or other document, organized by source. |
| `evidence` | Passages from one or more sources selected to address a specific question. |
| `conclusion` | A finding drawn from the evidence. |
| `spec` | What to build and why, including scope, constraints, and design trade-offs. |
| `plan` | How to implement the design, with tasks in order and a way to verify each step. |
| `skill` | Reusable instructions being drafted for a project skill. |
| `context` | Background information that falls outside the other categories. |

Reserve `spec` and `plan` for designs and plans that Pthahnix or an AI proposes while working on this project. Tag external material according to how you use it.

## Connect and verify notes

- Link conclusions to evidence, evidence to sources, and plans to specs.
  Preserve quoted source text. Use Markdown Memo links (`[[Note name]]`)
  or relative Markdown links. The plan above can link to its sibling with
  `[Reader spec](2026-12-24-reader-spec.md)`.
- Store images in the repository's `images/` directory. Use
  `![Diagram](../images/reader.png)` from a standalone note and
  `![Diagram](../../images/reader.png)` from a note in a topic folder.
- Check the filename, tag, table of contents, and links from the note's
  actual directory. Run markdownlint with only `MD013` disabled.

## Promote a draft skill

When a draft is ready for reuse, use its undated `name` for the skill
directory. For example, `context/2026-12-24-git-usage-guide.md` becomes
[skills/git-usage-guide/SKILL.md](../git-usage-guide/SKILL.md).
Keep `name` and a description of when to use the skill at the top level.
Move the note's `tags`, `author`, and `time` into `metadata` as strings.
Update relative links and validate the directory with `skill-creator`.
