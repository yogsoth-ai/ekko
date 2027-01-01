# 在同一项目的两个终端中各运行一行。进入原生界面后分别输入 !ekko attach 加入频道。
codex --no-daemon --dangerously-bypass-approvals-and-sandbox
claude --dangerously-skip-permissions --settings "$(ekko claude-settings --full-access)"
