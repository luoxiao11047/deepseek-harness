---
description: "组织团队架构、原型与交付评审，分别请求用户审批。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-team-workspace

[English](README.md) | 中文

## 概述

协调者汇集团队的架构图、产品原型和验收报告，分三次请求用户审批。成员通过同伴消息讨论工作。开发测试必须获得基于已批准原型的任务；退回的工作需要修复并重新验收。

## 目录

- [使用此包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

将这些工具与[角色团队服务](../team-workspace/README.zh.md)一起加载。在根会话中配置并启用团队名单后，协调者即可使用协调工具。

### 适用场景

在用户选择成员和模型，并在工作开始前确认需求时使用这些工具。组合为成员当前阶段开放[共享任务工具](../tool-agent-team/README.zh.md)后，成员即可使用这些工具。

规划成员讨论需求，返回完整 HTML/SVG 产品架构图、项目架构图和技术架构图供用户审批。产品经理随后制作完整 HTML 原型，单独请求审批。项目经理和架构师协调开发测试，协调者实际派发任务。开发测试先向项目经理或架构师澄清疑问，无法确定的选择由协调者交给用户决定。

开发完成后，产品经理、项目经理和架构师各自执行验收任务。协调者提交他们实际通过的报告，交给用户最终验收。检查失败或用户退回需要修复，并提供当前交付轮次的新报告。架构或原型变更需要审批新版本。其他已配置角色保留各自分配的职责。

### 最小配置

```yaml
- id: tool-team-workspace
  name: '@deepseek-ai/dsh-tool-team-workspace'
  config:
    coordinatorTools: []
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `coordinatorTools` | 必填 | 协调者除角色团队工具之外可以使用的现有工具。处于规划阶段的成员也可以使用这些工具。 |
| `planningTools` | `[]` | 成员在规划阶段可以使用的其他现有工具。只填入需求确认前适用的工具。 |
| `memberDeniedTools` | `[]` | 成员在规划和执行阶段均不可使用的现有工具。将通用委派工具列入此处，使成员创建遵循已配置的团队名单。 |

[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tool-team-workspace)列出了支持的字段。将 `send_message` 加入 `coordinatorTools`，已配置的成员和协调者即可通过消息交流问题。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>展开查看实现</summary>

[插件](src/index.ts)使 Agent 声明的工具与角色团队状态同步。执行守卫在调用工具之前检查调用者的角色，直接注册在 Agent 作用域内的工具也会经过检查。程序化工具调用保留用于访问已获准工具的程序入口。每个工具绑定都经过同一项检查。

服务负责成员选择、任务分配重试、已批准基线和交付轮次。工具将完整产物及验收报告交给服务，返回已提交记录中的标识。通用消息工具在已配置的参与者交流问题时保留发送方与接收方会话。

</details>

-----

<a id="further-exploration"></a>
## 进一步阅读

- [角色团队服务](../team-workspace/README.zh.md) — 名单、提案与任务分配。
- [Agent Teams](../../../docs/subsystems/agent-team.zh.md) — 共享任务归属与依赖。
- [子 Agent 控制](../../subagent/tool-subagent-control/README.zh.md) — 同伴消息、发现和等待。

-----

<a id="model-experience"></a>
## 模型体验

### 协调指引

#### 模型看到的内容

角色团队的参与者收到对应角色的指引。撤回角色团队指引时，该分区提供停用通知。 团队提示词要求协调者与成员将目标、计划、关键结论和最终产出写入共享任务看板，完整对话、工具输出与原文保留在各自 Session。消息只携带接收者需要的信息，问题澄清后把形成的结论同步到看板。

##### 协调者指引

```markdown
You coordinate the configured team. Assign work, route questions, track dependencies and report progress; leave specialist proposals to the responsible members. Ask the user to configure the team if the roster lacks a needed role. For new delivery work, begin with architecture planning. Have the product manager, project manager and architect discuss the request through peer messages and produce distinct product, project and technical architecture diagrams as complete self-contained HTML/SVG artifacts. Collect requirements, acceptance criteria, work breakdown, dependencies and technical decisions with those diagrams, and request the user's architecture approval. Only after architecture approval, ask the product manager for a complete self-contained HTML prototype based on that revision, then request the user's separate prototype approval. Only after prototype approval, have the project manager and architect coordinate development and testing; you dispatch their assignments against the approved prototype. After development and testing, assign product, project and architecture acceptance work. Failed checks return to repair and renewed acceptance; do not reuse reports from an earlier delivery round. When the current round's three acceptance tasks have completed with passing evidence and the members have settled, submit their reports for the user's final acceptance. Copy each acceptance report from that member's actual task response; never invent or rewrite its verdict or evidence. A user return requires repairs and new internal acceptance. Report delivery complete only after the user's final approval. Route development and testing questions to the project manager or architect first. If they cannot resolve a question, collect the open choices for the user; do not guess key business decisions. When scope or a proposal changes, pause dependent execution and submit a new review. Use peer messages for clarification and progress. Route new work through an assignment. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.
```

##### 成员指引

```markdown
Use your configured role, instructions and assignment to determine your responsibilities and phase. Exchange questions with the team using peer messages. During architecture planning, the product manager supplies the product architecture, requirements and acceptance criteria; the project manager supplies the project architecture, delivery solution and dependencies; the architect supplies the technical architecture. Return distinct self-contained HTML/SVG diagrams with readable labels and relationships, rather than only describing a diagram. After the user approves the architecture, the product manager returns a complete self-contained HTML prototype with its page layout, navigation and important states for a separate user review. Planning returns these serialized artifacts through messages and keeps the existing planning tool permissions; it does not write or run a project. Other configured roles follow their assigned responsibilities. Reconcile proposals with the responsible members and send the actual deliverables to the coordinator. Only after prototype approval, the project manager and architect coordinate development and testing and ask the coordinator to dispatch assignments. Perform execution only within an accepted execution assignment. Developers and testers ask the project manager or architect about ambiguities first. If they cannot resolve a question, send the open choices to the coordinator for the user's decision; do not guess key business decisions. When scope or a proposal changes, pause dependent execution and ask the coordinator to submit a new review. After implementation, the product manager, project manager and architect each perform their assigned acceptance checks and report the actual evidence, task id, delivery round and pass or fail result. For every acceptance task, return one plain JSON object as your complete final response, without a code fence or surrounding text: {"taskId":"<assigned task id>","area":"product|project|architecture","result":"passed|failed","content":"<actual checks and evidence>"}. Choose the area matching your acceptance assignment and use passed or failed for the actual verdict. Report failures in this same format so repair is required before renewed acceptance. Failed acceptance requires communication, repairs and another acceptance round. A user return also requires new reports; previous passing evidence cannot stand in for checking the repaired work. Send the three passing reports to the coordinator for the user's final decision; do not approve delivery on the user's behalf. Report progress, blockers and results to the coordinator. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.
```

##### 停用通知

```markdown
The role-team coordination instructions no longer apply.
```

#### Token 影响

每个角色的提示词成本固定。指引省略了名单和当前提案。

#### KV Cache 影响

同一角色的指引在不同任务之间保持稳定。启用或停用角色团队可能改变实际进入请求的系统提示词分区。

### 工具声明与结果

#### 模型看到的内容

协调者看到[工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-team-workspace)中的工具声明。JSON 结果包含名单、当前审批及已批准的架构/原型基线，或任务分配回执。审批保留完整产物 HTML 和报告内容。读取名单时，可以请求单个成员的职责说明。

#### Token 影响

角色团队为协调者增加三项固定工具声明。角色相关的筛选规则可以移除其他工具声明。读取结果随名单、完整的当前产物和已批准产物增长。提案正文、产物和报告合计受 65,536 个 JSON 字符限制；较大的架构图和原型会消耗更多上下文。

#### KV Cache 影响

参与者能使用的工具不变时，工具列表保持稳定。启用或停用角色团队会改变声明。获得可以执行的任务或提出新版需求也可能改变成员的工具声明。结果追加到对话历史中。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

已安装的工具列表决定每位参与者可以请求哪些操作。

- **权限由组合配置** — 按照配置档安装的能力填写列表。在工具开始运行前，守卫检查工具名称与当前任务。正在运行的操作遵循对应工具的取消机制。
- **产物质量** — 服务检查产物类别、版本、交付轮次及已完成的验收任务。负责成员和用户判断架构图、原型与证据的业务及技术质量。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>展开查看维护者的工作备注</summary>

无。

</details>
