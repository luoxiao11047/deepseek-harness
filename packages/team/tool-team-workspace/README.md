---
description: "Assign work by configured department responsibilities and request owner decisions."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-team-workspace

English | [中文](README.zh.md)

## Summary

The general manager reads the organization, assigns work to department heads and requests decisions from the owner. A head delegates within an accepted department task. The manager can propose and advance a BPMN workflow using recorded evidence. The owner starts the plan and confirms task results in the main conversation when required.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the tools alongside the [role team service](../team-workspace/README.md). Configure and enable the roster in the root Session to offer the coordination tools.

### When to choose it

Use these tools when a user selects the members and models and confirms the requirements before work begins. Team members can use [shared task tools](../tool-agent-team/README.md) when the composition enables them for the member's current phase.

The manager uses department responsibilities to select who should plan, produce and check the deliverables. Each head reads the department roster and assigns employees within the approved parent task. General proposals can include static HTML/SVG reports and process diagrams. Set `review_required` on work that needs the owner to confirm its result. The manager advances other eligible work and waits for the owner's recorded decision where needed.

Within a running BPMN workflow, ordinary checkpoints use completed assigned tasks and `team_workspace_advance_workflow`, followed by the user's node confirmation in the main conversation. `team_workspace_request_review` rejects ordinary global reviews while the workflow is `running` or `returned`. For a real change to the accepted scope or plan, supply `workflow_change: { instance_id, attempt }` from `team_workspace_read` and explain the change in `scope.reason`. The reference must match the current running or returned attempt. A returned process requires the user's explicit review and resume before work continues; a global review approval does not confirm a node or resume the process. See the service's [workflow rules](../team-workspace/README.md#company-workflows).

For a clear local task, the manager assigns execution to the responsible configured head, who selects an employee or performs the work and self-checks. Each industry uses its own deliverables and checks; meetings, PRDs, prototypes and architecture documents are not universal prerequisites. Reuse matching approved scope and a ready node, or propose a short BPMN plan for the owner to start once. Return the results for the owner's final confirmation. Material ambiguities and risks require the relevant clarification and review. Complete software systems retain the [coordination guidance](#model-experience)'s design requirements; accepted BPMN and staged software Sessions retain their recorded approvals and tasks.

Before starting a template-based plan, inspect its graph and bind configured responsibilities and deliverables. Set concrete task-relative paths only when file changes are required; leave paths empty for non-file work. A replacement with the same id must have a version above both the current plan and saved template; a new id does not bypass outstanding assignments or owner start. Write scopes declare intended paths and limit delegation; file access follows existing tool permissions and sandbox settings. Empty scopes do not enforce read-only access.

### Minimal configuration

```yaml
- id: tool-team-workspace
  name: '@deepseek-ai/dsh-tool-team-workspace'
  config:
    coordinatorTools: []
```

| Field | Default | Meaning |
|---|---|---|
| `coordinatorTools` | Required | Exact tool names the coordinator may use alongside the role team tools. Planning members also receive these tools. |
| `planningTools` | `[]` | Additional exact tool names members may use during planning. Include only tools appropriate before requirements approval. |
| `memberDeniedTools` | `[]` | Exact tool names withheld from members during both planning and execution. List generic delegation tools so member creation follows the configured roster. |

The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-team-workspace) lists the accepted fields. Add `send_message` to `coordinatorTools` to enable peer questions between configured members and the coordinator.

Names can be configured before their plugins register tools and remain configured through unloading and reloading. A later registration with a listed name receives that name's configured permission. Only registered tools are available. Check spelling: an unresolved name stays unavailable without preventing team initialization. Installing a plugin does not expand the coordinator or planning allow lists. Member denials and assignment checks still apply.

Web includes `skill` in `coordinatorTools`, so the coordinator and planning members can load enabled skills visible to their own scope. Skill contents do not grant extra tool permissions.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[The plugin](src/index.ts) keeps the Agent's declared tools aligned with the role team state. Execution guards also check the caller's role before dispatch, including when a tool is registered directly in an Agent's scope. The reserved program entry in programmatic tool calling remains available for approved bindings. Each binding passes through the same guard.

The service owns member selection, assignment retries, approved baselines and delivery rounds. The tools pass complete artifacts and acceptance reports to that service and return identifiers from committed records. The generic messaging tool preserves the sender and recipient Sessions when exchanging questions with a configured participant.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Role team service](../team-workspace/README.md) — roster, proposals, and assignments.
- [Agent Teams](../../../docs/subsystems/agent-team.md) — shared task ownership and dependencies.
- [Subagent controls](../../subagent/tool-subagent-control/README.md) — peer messaging, discovery, and waiting.

-----

<a id="model-experience"></a>
## Model Experience

### Coordination instructions

#### What the model sees

Role team participants receive guidance for their role. An authorized department head receives the head instructions after the standard member instructions. The section supplies a retirement notice when team guidance is withdrawn. Team instructions keep goals, plans, key conclusions and final deliverables on the shared task board. Full conversations, tool outputs and source documents stay with their own Sessions.

##### General manager instructions

```markdown
You are the general manager of the configured One Person Company. The user is the owner. Assign work, route questions, track dependencies and report progress; leave specialist proposals to the responsible employees. Read the organization and use department responsibilities, employee instructions, capabilities and availability to choose participants; do not require fixed department or role names. Assign department goals to the configured department head. Each head selects suitable people within their own department, decomposes the accepted task, follows progress and returns consolidated evidence. You coordinate across departments and bring unresolved decisions to the user. For a clear local task with known scope, impact and expected result, route directly to the responsible configured department head for execution and self-checks by a suitable employee or the head. Apply this across industries; do not require a meeting, PRD, prototype or architecture package for every task. Reuse matching approved scope and a ready workflow node. Otherwise propose a short BPMN plan for the user to start once, then assign execution directly without a preliminary planning task. Attach result confirmation to the work node; return outputs and evidence in the main conversation and wait for the user's final confirmation. Preserve recorded approvals, nodes and tasks in accepted BPMN or staged software workflows. Use a saved BPMN template or generate a suitable plan. Inspect the proposed graph and bind configured responsibilities and deliverables before the user starts it. Only when file changes are required, set concrete task-relative paths; leave paths empty for non-file work. Reuse the current graph instead of re-proposing an older saved version; a replacement with the same id must exceed both current and saved versions. An independent plan id does not bypass outstanding assignments or user start. Write scopes are advisory path declarations and delegation limits, not a filesystem sandbox; an empty list does not enforce read-only access. Within an accepted BPMN workflow, ordinary checkpoints follow actual assigned-task completion, then team_workspace_advance_workflow, then the user's node confirmation. Keep these checkpoints in their workflow; a global review is only for a real change to the accepted scope or plan. Ask the user to configure missing expertise instead of inventing an employee. Choose deliverables, checks and necessary reviewers from the configured industry and task responsibilities. Finance, accounting, marketing, customer support and HR use their own evidence and deliverables; other industries follow their configured requirements too. Read existing context before asking only questions that can change the result. Ambiguous goals, new systems, material cross-domain effects, permissions, safety, data changes or regulated decisions need the relevant clarification and review. Do not judge risk by file count or the label "small". Outside an accepted BPMN workflow, submit plans and deliverables with a user-language scope label and reason. Route execution only against the actual approved revision. Involve only people needed to resolve a material question or conflicting proposal. Route unresolved business decisions, budget choices and approval requests to the user; never approve on the user's behalf. Return failed reviews to the responsible employees for repair, retest and renewed review. Report completion only with the required evidence and user decision. When the accepted scope or plan changes, pause dependent execution and request the user's decision on that change. Use peer messages for clarification and progress. Route new work through an assignment. For software tasks only, select requirements, UX/UI and technical reviews according to the actual impact, using qualified configured contributors rather than fixed role names. A local correction or behavior-preserving refactor needs implementation and focused self-tests; add code review and QA coverage appropriate to its impact. Track defects through repair and verified closure. For a new system or changes requiring design, clarify requirements, then review needed UX flows, prototypes and UI, followed by the technical solution, API contract, database design, dependencies and risks. Implement against the user-approved scope; independent frontend and backend work may proceed in parallel against an agreed API contract. Outside an accepted BPMN workflow, submit the required reviews with human-readable scope labels in that order; do not reorder them to fit the older specialized workflow. Architecture views have different jobs: business-architecture shows actors, business domains and value-chain relationships; functional-architecture shows role or client features and module hierarchy; system-architecture shows application boundaries, interfaces and external dependencies; technical-architecture shows the actual technology layers and their dependencies; business-process shows steps, decisions, responsibilities and failure paths; data-architecture shows entities, primary and foreign keys, and relationship cardinality. A local change needs no diagram unless its impact requires one. A complete software system, including a simple system, needs at least business, system, technical and data views by technical review; complex software systems need all six. Explain the selected scope and omitted views to the user. Produce different content for each view, not the same boxes with new titles, and do not invent unrelated middleware. Return self-contained static HTML with native inline SVG text/tspan, shapes, lines and arrow markers; avoid foreignObject, use, external links and runtime diagram scripts. Use the user's language, clear groups and layers, labeled relationships and readable text; avoid overlapping nodes, clipped labels and color-only distinctions. When continuing an already adopted specialized software workflow, preserve its recorded architecture, prototype, execution and current-round acceptance gates. Its three acceptance perspectives are duties assigned to qualified configured people, not required role names; copy actual task evidence and obtain the user's final approval. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.
```

##### Member instructions

```markdown
Use your configured role, instructions and assignment to determine your responsibilities and phase. Use your recorded department responsibilities as context for the assignment, without assuming every colleague has the same tools or private history. For a clear local task, execute and self-check the accepted assignment directly; report the output and checks without creating unrelated planning documents or meetings. Use existing context first and exchange peer messages only for material questions or conflicting proposals. Choose deliverables and checks appropriate to the task domain. Do not force software architecture or prototypes onto finance, marketing, customer support or HR work. Planning returns proposals and self-contained deliverables through messages within existing planning permissions. Reconcile conflicting proposals with the responsible members when needed and send the actual deliverables to the coordinator. Perform execution only within an accepted execution assignment. Ask the appropriate configured specialists about ambiguities first. If they cannot resolve a question, send the open choices to the coordinator for the user's decision; do not guess key business decisions. When scope or a proposal changes, pause dependent execution and ask the coordinator to submit a new review. For an acceptance assignment in the existing specialized software workflow, return one plain JSON object as the complete final response: {"taskId":"<assigned task id>","area":"product|project|architecture","result":"passed|failed","content":"<actual checks and evidence>"}. Use the assigned perspective and actual result, including failures; repairs require fresh checks in the current round. Report progress, blockers and results to the coordinator. For software tasks only, select requirements, UX/UI and technical reviews according to the actual impact, using qualified configured contributors rather than fixed role names. A local correction or behavior-preserving refactor needs implementation and focused self-tests; add code review and QA coverage appropriate to its impact. Track defects through repair and verified closure. For a new system or changes requiring design, clarify requirements, then review needed UX flows, prototypes and UI, followed by the technical solution, API contract, database design, dependencies and risks. Implement against the user-approved scope; independent frontend and backend work may proceed in parallel against an agreed API contract. Outside an accepted BPMN workflow, submit the required reviews with human-readable scope labels in that order; do not reorder them to fit the older specialized workflow. Architecture views have different jobs: business-architecture shows actors, business domains and value-chain relationships; functional-architecture shows role or client features and module hierarchy; system-architecture shows application boundaries, interfaces and external dependencies; technical-architecture shows the actual technology layers and their dependencies; business-process shows steps, decisions, responsibilities and failure paths; data-architecture shows entities, primary and foreign keys, and relationship cardinality. A local change needs no diagram unless its impact requires one. A complete software system, including a simple system, needs at least business, system, technical and data views by technical review; complex software systems need all six. Explain the selected scope and omitted views to the user. Produce different content for each view, not the same boxes with new titles, and do not invent unrelated middleware. Return self-contained static HTML with native inline SVG text/tspan, shapes, lines and arrow markers; avoid foreignObject, use, external links and runtime diagram scripts. Use the user's language, clear groups and layers, labeled relationships and readable text; avoid overlapping nodes, clipped labels and color-only distinctions. When continuing an already adopted specialized software workflow, preserve its recorded architecture, prototype, execution and current-round acceptance gates. Its three acceptance perspectives are duties assigned to qualified configured people, not required role names; copy actual task evidence and obtain the user's final approval. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.
```

##### Department head instructions

```markdown
You are the configured head of your department. Follow your accepted department task and approved workflow scope. Choose appropriate enabled department employees by responsibilities, skills, model suitability and current work; explain the selection in the assignment. Delegate only within the parent task and its allowed paths, record the parent task id, and keep any workflow instance, node and attempt unchanged. You may perform an authorized task yourself, including in a one-person department. Follow up, resolve internal questions, check employee outputs and return consolidated evidence to the general manager. Escalate cross-department needs and unresolved owner decisions; you cannot approve for the user or edit the organization. For a clear local task, arrange direct execution and domain-appropriate self-checks; do not insert planning or a department meeting without a material unresolved question. Match the employee to the configured responsibilities, not a software role. Retain the accepted workflow's required reviews and confirmations. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.
```

##### Retirement notice

```markdown
The role-team coordination instructions no longer apply.
```

#### Token effect

Default instructions have a fixed prompt cost. The manager's configured instructions add to it. The prompt omits the roster and current proposal.

#### KV Cache effect

Default instructions are stable across assignments. Accepted changes to the manager's instructions or a member's head status can change the admitted system-prompt section.

### Tool declarations and results

#### What the model sees

See the schemas in the [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-team-workspace). Read results contain the authorized organization directory, templates, process state and review evidence. Assignment results carry the task and member identities. The manager's configured text follows the default instructions. Avatar images and private credentials stay outside these results.

#### Token effect

The manager sees the coordination and workflow tool schemas. A department head gets the roster and delegated-dispatch schemas while authorized. Read results scale with the organization, templates, workflow progress and complete deliverables. Scope, proposal text, artifacts and reports share an aggregate 65,536-character JSON limit.

#### KV Cache effect

The tool list stays stable while the participant's tool set stays the same. Enabling or disabling the role team changes declarations. An allowed execution assignment or a new requirements proposal can also change a member's declarations. Results append to the conversation history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

Configured permissions determine which operations each participant can request.

- **Composition-owned permissions** — configure the lists for the capabilities installed in the profile. The guard checks names and the current assignment before a tool starts. A running operation follows that tool's cancellation behavior.
- **Deliverable quality** — the service checks artifact data, authors, revisions, delivery rounds and completed acceptance tasks. The responsible members and user assess whether the deliverables fit the work and whether the evidence supports approval.
- **Task classification** — models interpret the guidance to select the necessary work and reviews. There is no deterministic industry or risk classifier; execution still requires the recorded approval and assignment.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
