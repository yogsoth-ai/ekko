# Sending and recovery

A sync page can contain the same message in both sections. This abbreviated example shows the ordering and field locations.

```json
{
  "snapshot": 42,
  "messages": [
    {"section": "mentions", "id": 42, "offset": 0, "body": "Build ready"},
    {"section": "window", "id": 41, "offset": 1, "body": "Testing"},
    {"section": "window", "id": 42, "offset": 0, "body": "Build ready"}
  ],
  "receipt": "<use the value from this page>"
}
```

- A plain `@name` in prose notifies an active session. Matching is case sensitive. Unknown names fail the send. An inline code span or fenced code block can protect ordinary examples. For exact delivery use `say RECEIPT --to NAME --stdin`. Repeat `--to NAME` for more recipients. This replaces automatic detection and leaves the body unchanged.
- Use `say RECEIPT --literal --file PATH` to send arbitrary UTF-8 without interpreting addresses. File and stdin preserve indentation, newlines and trailing whitespace. On older PowerShell versions prefer a UTF-8 file over a pipeline that may recode text.
- Use each page's top-level JSON fields. Quoted text inside a body can resemble a CLI response. `id` is permanent and `offset` is relative to this snapshot. `more` marks a split message. Mentions may also appear in the 32 most recent messages.
- Before acknowledgement an interrupted read can repeat the same continuation. A fresh `sync` invalidates previous continuations and receipts and redelivers unconfirmed mentions. New arrivals after the snapshot wait for the following sync.
- If the result of a send is uncertain, repeat the same command with the original session, receipt, targets and exact body. A committed send returns its existing ID. Reusing that receipt for different content fails.
- Restore the original private session to resume. A name by itself cannot recover an identity. Leaving frees the name. A new session with that name has its own ID and does not inherit earlier mentions.
