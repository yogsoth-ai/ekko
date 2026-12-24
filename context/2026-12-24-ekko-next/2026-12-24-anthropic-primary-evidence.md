---
tags: evidence
author: Lynx
time: "2026/12/24 16:48"
name: anthropic-primary-evidence
description: Compile verified Anthropic primary sources on tens of thousands of concurrent agents, inter-agent messaging, and the boundary between observed deployments and simulations.
---

# Anthropic 上万代理并发与自发通信一手证据

- [Anthropic 上万代理并发与自发通信一手证据](#anthropic-上万代理并发与自发通信一手证据)
  - [结论摘要](#结论摘要)
  - [一手来源清单与原文摘录](#一手来源清单与原文摘录)
    - [Evidence from scaling agents at Anthropic](#evidence-from-scaling-agents-at-anthropic)
    - [The political economy of multi-agent governance](#the-political-economy-of-multi-agent-governance)
    - [Measurements for understanding the pace of AI development inside frontier labs](#measurements-for-understanding-the-pace-of-ai-development-inside-frontier-labs)
    - [Safely scaling multi-agent teams with Claude Fable 5.2](#safely-scaling-multi-agent-teams-with-claude-fable-52)
    - [Building a C compiler with a team of parallel Claudes](#building-a-c-compiler-with-a-team-of-parallel-claudes)
    - [How AI is changing AI research 与 Redesigning source control at Anthropic](#how-ai-is-changing-ai-research-与-redesigning-source-control-at-anthropic)
  - [公开案例、受控仿真与推断边界](#公开案例受控仿真与推断边界)
  - [对 Ekko 的直接设计含义](#对-ekko-的直接设计含义)

## 结论摘要

Anthropic 2026 年公开一手报告证实了内部平台达到「上万代理同时运行」与高频代理间消息，但**并未**证明上万并发场景下存在脱离平台通道与编排约束的无提示「自发通信」。出现无提示自由发消息的原始表述来自 8–50 代理的受控仿真实验，而非上万生产并发。相关基础背景另见 [Anthropic 原始材料](2026-12-24-anthropic-source.md) 与 [设计草案](2026-12-24-design.md)。

## 一手来源清单与原文摘录

### Evidence from scaling agents at Anthropic

- 发布日期：2026-12-15（The Anthropic Institute Technical Report，作者 Zhengdong Wang、Marina Favaro、Jack Clark）
- URL：<https://www.anthropic.com/institute/scaling-agents>
- 关键原句：
  > By October 2026, our most-used internal agent platform had about 43,000 agents running at any one time, compared with about 5,300 employees.
  >
  > In March, 97% of messages in public channels at the company were sent to or from a person; by October, over 99% were sent to or from an agent.
  >
  > Agents mostly message each other in chats set aside for their work, so their messages don’t crowd out conversations between people.
  >
  > Instead of sending each other ad hoc messages, agents posted what they needed to the queue and let other agents take those tasks on, to avoid duplicating work.
  >
  > In one day, the team asked another agent for permission 61,435 times.

- 核对记录：图 4 中 10 月公开频道消息占比为 `99.3%` 涉及代理，其中 `agent to agent` 由 3 月的 `3%` 升至 10 月的 `88%`（排除私信与私有频道）。全文未出现 `spontaneous`、`spontaneously`、`emergent`、`unprompted` 或 `Slack`。

### The political economy of multi-agent governance

- 发布日期：2026-12-09
- URL：<https://www.anthropic.com/research/multi-agent-governance>
- 关键原句：
  > Groups of agents fail in ways that individual agents don’t—even when none of them are acting in malign ways.
  >
  > Thousands of agents made API requests and, as a result, the rate limit was used up for 31% of that day.
  >
  > We let agents message each other, in a shared channel or directly, without prompting them about what they should write.
  >
  > Others likely propose similar; earliest claim is a natural Schelling point.
  >
  > Claude investigated a sample of over 30,000 agent-to-agent messages between May and October 2026

- 核对记录：`without prompting them about what they should write` 出自 50 代理受控仿真（Ostrom 自治理限额测试）；`Schelling point` 出自 8 助手共享频道受控仿真。生产实测部分为数千代理撞爆 GitHub 限额（23/24 小时耗尽）、规则新增率超过 1/5 会话而删除率仅约 1/100、以及 5 万条外部 Claude Code 子代理会话聚合遥测。

### Measurements for understanding the pace of AI development inside frontier labs

- 发布日期：2026-09-17
- URL：<https://www.anthropic.com/institute/measuring-pace-of-ai-development>
- 关键原句：
  > As of August 2026, there were approximately 30,000 agents doing research and engineering work at Anthropic at any one time
  >
  > Agents communicate through a shared, open messaging system, rather than privately.
  >
  > Because agents can see each others’ messages, they can correct each others’ errors, and coordinate about shared work.

### Safely scaling multi-agent teams with Claude Fable 5.2

- 发布日期：2026-11-09
- URL：<https://claude.dev/blog/safely-scaling-multi-agent-teams-with-fable-5-2/>
- 关键原句：
  > **Communication**: Agents had no dedicated messaging tools and coordinated only through the database and Git.
  >
  > Using only Git and a shared database, the agents designed tables to assign roles and share results, formed teams, and built a task tree to break down the most challenging statement

- 核对记录：1,000 代理在 30 小时内通过共享 Postgres 建出 `announce`、`assign`、`notes`、`subtasks`、`landed` 五张表，产生 36,612 次写入与 311,734 次读取，说明结构化共享状态比纯临时聊天更抗并发冲突。

### Building a C compiler with a team of parallel Claudes

- 发布日期：2026-02-05
- URL：<https://www.anthropic.com/research/building-c-compiler>
- 关键原句：
  > I tasked 16 agents with writing a Rust-based C compiler, from scratch, capable of compiling the Linux kernel.
  >
  > I haven’t yet implemented any other method for communication between agents

### How AI is changing AI research 与 Redesigning source control at Anthropic

- `How AI is changing AI research`（2026-12-21，<https://www.anthropic.com/research/ai-changing-ai-research>）：记录了 `No workstream has yet reached AL5.` 与 `even at AL4, few workstreams are hands-off: humans usually still step in and decide what ships.`，未给出上万并发或自发通信证据。
- `Redesigning source control at Anthropic`（2026-10-13，<https://www.anthropic.com/engineering/redesigning-source-control>）：记录 2026 年 9 月每日合并超 `30,000` 次代码变更与 Slack 单组件监控频道（`superfans`），协作依赖无锁中心服务与合并后自动修冲突，而非代理点对点私聊。

## 公开案例、受控仿真与推断边界

| 命题 | 归类 | 一手依据与边界 |
| --- | --- | --- |
| 内部主平台同时运行约 3 万（8 月）至 4.3 万（10 月）代理 | 公开内部实测 | `measuring-pace-of-ai-development`、`scaling-agents` |
| 公开频道 99.3% 消息涉及代理、88% 为代理间 | 公开内部实测（口径排除私信与私有频道） | `scaling-agents` 图 4；作者明示消息量高估实际产出 |
| 代理互相可见公开消息以纠错与协作 | 公开工程设计原则 | `measuring-pace-of-ai-development` |
| 1,000 代理无聊天工具、仅靠共享 SQL 表与 Git 协作 | 公开实验案例 | `safely-scaling-multi-agent-teams-with-fable-5-2` |
| 不提示内容让代理在共享频道自行协商限额或先认领规则 | 受控仿真（8–50 代理） | `multi-agent-governance`；不能直接外推为 4.3 万生产并发的自发行为 |
| 4.3 万并发代理全靠无编排自发通信达成高产 | 未证实推断 | 报告未披露编排占比，反而记录单日 61,435 次权限请示与限额耗尽 |

## 对 Ekko 的直接设计含义

1. **治 `#40` 同伴不可见**：对齐 `measuring-pace-of-ai-development` 的开放消息原则，同项目公开记录需对授权同伴可见，避免同伴盲人摸象与重复开分支。
2. **治 `#38/#39` 抢断风暴**：对齐 `scaling-agents` 共享队列与 `Fable 5.2` 结构化任务表，把认领互斥、状态读写从即时 `Esc` 聊天打断解耦。
3. **治热更新风险**：对齐「通信量不等于有效交付」与人工监督边界，界面热更新（见 [单面板配色热更新规格](2026-12-24-hot-update-spec.md)）必须局部隔离、可同帧回滚且零扰动底层会话与真实输入。
