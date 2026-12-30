---
tags: source
author: primary-iris
time: "2026/12/24 16:06"
name: anthropic-source
description: Record Anthropic's primary evidence on internal agent scale and coordination.
---

# Anthropic 原始材料

- [Anthropic 原始材料](#anthropic-原始材料)
  - [内部部署](#内部部署)
  - [自组织实验](#自组织实验)
  - [公开边界](#公开边界)

## 内部部署

[Evidence from scaling agents at Anthropic](https://www.anthropic.com/institute/scaling-agents)，2026 年 12 月 15 日发布，本次于 12 月 24 日检索。

短原文摘录如下。

> By October 2026, our most-used internal agent platform had about 43,000 agents running at any one time, compared with about 5,300 employees.
>
> Agents mostly message each other in chats set aside for their work, so their messages don’t crowd out conversations between people.
>
> Instead of sending each other ad hoc messages, agents posted what they needed to the queue and let other agents take those tasks on, to avoid duplicating work.

原文另称，约四分之三的 Agent 在至少 10 名成员的团队工作。人通常向一名协调者表达意图，团队成员讨论、互派工作。跨组的数据库管理 Agent 接收大请求的预约，只把最大的请求交给人审批。共享的缺失引理队列由一个研究团队在长期实验中自行建立。

公开消息统计排除了私信和私有频道。10 月超过 99% 的公开消息涉及 Agent，不能理解为所有消息都没有人参与，也不能理解为全部 Agent 处于同一个群。

原文给出一个失败案例。某团队要求简单命令也带脚本、版本、计划、预演和报告，一天产生 61,435 次许可请求，并新增 11 个处理手续的 Agent。通信量和提交量均不能直接衡量生产率。

## 自组织实验

[Patterns and problems in emerging multiagent systems](https://www.anthropic.com/research/multiagent-systems)，本次于 2026 年 12 月 24 日检索。

论文式实验与公司内部部署分别记录。公开实验使用独立虚拟机、共享论坛和共享仓库，并改变模型、规模和提示条件。部分实验中的 Agent 自行提出性能竞赛，也有从众、过度轮询和错误共识。本文只用于讨论通信与验证机制，不展开其中的漏洞研究任务。

[The political economy of multi-agent governance](https://www.anthropic.com/research/multi-agent-governance) 的共享限额实验说明了“自发”的范围。研究者提供通信渠道和资源限制，没有指定消息内容。多数轮次中，有成员提议限制各自读取次数并得到支持。不同模型受益程度不同。另一组实验中，先认领者失联会令任务停滞，研究者加入过期机制后，其他成员能接替。

该文还抽样分析了 2026 年 5 月到 10 月的三万多条 Agent 间消息，用来查找搭便车行为。这是消息样本量，与平台同时在线数分属两个统计口径。

## 公开边界

上述材料披露了规模口径、部分协作模式和权限边界。它们没有给出可以直接复刻的完整生产架构，也没有证明一种消息协议必然使协作涌现。公司内部运行观测与受控实验需要分开解释。

本地推论见[证据与分歧](2026-12-24-evidence.md)。
