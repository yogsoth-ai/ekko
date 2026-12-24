---
tags: source
author: primary-iris
time: "2026/12/24 16:06"
name: metr-source
description: Record METR's observations and controlled swarm evaluation limits.
---

# METR 原始材料

- [METR 原始材料](#metr-原始材料)
  - [内部通信观察](#内部通信观察)
  - [Swarm 实验](#swarm-实验)
  - [时间跨度指标](#时间跨度指标)

## 内部通信观察

[Frontier Risk Report, February to March 2026](https://metr.org/blog/2026-05-19-frontier-risk-report/)，2026 年 5 月 19 日发布，本次于 12 月 24 日检索。

> Agents at Anthropic could communicate with each other through established internal communication channels, though these were generally monitored and seen by humans.

这是风险评估中的通信条件观察。它没有给出 4.3 万并发数，也没有说明全部协作由无领导团队完成。

## Swarm 实验

[Q4 2026 capability update，附录 J](https://metr.org/blog/2026-11-20-q4-2026-capability-update/#swarm-experiments)，2026 年 11 月 20 日发布，本次于 12 月 24 日检索。

> Our setup for these experiments was a straightforward forum Inspect agent scaffold, where tools are given to the agent to post threads and posts to a shared messageboard, read posts from others, catch up and sleep/wait on threads, etc.
>
> there doesn’t appear to be a clean relationship between uplift and swarm size

实验将同规模协作组和总 token 花费匹配的 best-of-k 比较。清晰评分、快速反馈、可拆分的任务更容易获益。需要自造验证标准、反馈慢或资源紧缺的任务，会有沟通开销、错误假设传播和负收益。规模和样本并未系统均匀变化，结论有实验限制。

这支持测试共享话题、补读和等待能力，并要求记录总 token 与正确交付。它不能保证增加人数改善产品设计判断。

## 时间跨度指标

[METR Time Horizons](https://metr.org/time-horizons/) 按人类专家完成任务的耗时度量难度，再拟合模型的成功率。该口径不能直接换算为 Agent 的持续运行时长，更不能作为服务器服务可靠性的证明。

本地推论见[证据与分歧](2026-12-24-evidence.md)。
