# Commit message examples

## Format

```text
<type>[(<scope>)][!]: <description>

[body]

[footer(s)]
```

Square brackets mark optional parts. Replace the placeholders in angle
brackets with your own text. Keep the parentheses around the scope when
you include one.

A minimal commit message looks like `fix: allow retries after a login timeout`.

## Fields

- `type` (required) identifies the kind of change. Use a lowercase type from
  the table below unless the repository specifies otherwise.
- `scope` (optional) identifies the affected module or component, such as
  `auth`, `api`, or `checkout`.
- `!` marks a breaking change. Place it immediately before the colon, as in
  `feat(api)!: paginate the user list`.
- `description` (required) briefly states what changed. Separate it from the
  prefix with a colon and one space.
- `body` (optional) explains why the change was needed, how the behavior
  changed, and who it affects. Leave a blank line after the subject line.
- `footer(s)` (optional) document breaking changes, reference issues, or
  credit co-authors. Leave a blank line before the first footer.

## Common commit types

| Type | Purpose | Example |
| --- | --- | --- |
| `feat` | Add a feature | `feat(auth): support email login codes` |
| `fix` | Fix a bug | `fix(cart): prevent duplicate items on double-click` |
| `docs` | Change documentation only | `docs: add local setup instructions` |
| `style` | Format code only | `style: standardize indentation and quotes` |
| `refactor` | Restructure code | `refactor(auth): extract token validation` |
| `perf` | Improve performance | `perf(search): eliminate duplicate queries` |
| `test` | Add or edit tests | `test(cart): cover checkout with an empty cart` |
| `build` | Update builds or dependencies | `build(deps): upgrade Vite` |
| `ci` | Update CI workflows | `ci: run unit tests in GitHub Actions` |
| `chore` | Perform routine maintenance | `chore: update .gitignore` |
| `revert` | Undo a commit | `revert: restore the home page cache policy` |

Conventional Commits requires `feat` for new features and `fix` for bug fixes.
The other types are common conventions that projects can adapt. Use
`refactor` when the change preserves existing behavior.

## Writing guidelines

- Start the description with an imperative verb such as `add`, `fix`, or
  `remove`.
- Omit the final period from the subject line. Avoid vague descriptions
  such as `update code` or `fix bugs`.
- Aim for 50 characters or fewer in the full subject line, including the
  prefix. Wrap the body at about 72 characters per line. These are
  readability guidelines. GitHub does not enforce these limits.
- Keep each commit focused on one logical change so reviewers can understand
  it and revert it independently.

## Breaking changes and GitHub issues

- Mark every breaking change with `!` before the colon, a
  `BREAKING CHANGE: <description>` footer, or both. Explain what breaks and
  how users can migrate.
- Use `Refs: #123` to reference an issue without closing it.
- Use `Fixes #123`, `Closes #123`, or `Resolves #123` to
  [close the issue automatically][closing-issues] when the commit reaches
  the default branch.

[closing-issues]: https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue

## Complete example

```text
feat(api)!: paginate the user list

Returning every user in one request caused timeouts for large teams.
The API now returns 50 users per page by default.

BREAKING CHANGE: The response is now an object instead of an array.
Read users from `items` and use `nextCursor` to fetch the next page.
Fixes #123
```
