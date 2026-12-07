---
description: "Coordinate team architecture, prototype and delivery reviews with human approval."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-team-workspace

English | [中文](README.zh.md)

## Summary

The coordinator collects the team's architecture diagrams, product prototype and acceptance reports for three separate user approvals. Members discuss their work through peer messages. Development and testing require an assignment against the approved prototype; returned work requires repair and renewed acceptance.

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

Planning members discuss the request and return complete HTML/SVG product, project and technical architecture diagrams for user approval. The product manager then produces a complete HTML prototype for separate approval. The project manager and architect coordinate development and testing, and the coordinator dispatches their assignments. Developers and testers take ambiguities to the project manager or architect; unresolved choices go to the user through the coordinator.

After implementation, the product manager, project manager and architect each perform an acceptance task. The coordinator submits their actual passing reports for final user acceptance. Failed checks or a user return require repairs and new reports for the current delivery round. Changing the architecture or prototype requires approval of its new revision. Other configured roles retain their assigned responsibilities.

### Minimal configuration

```yaml
- id: tool-team-workspace
  name: '@deepseek-ai/dsh-tool-team-workspace'
  config:
    coordinatorTools: []
```

| Field | Default | Meaning |
|---|---|---|
| `coordinatorTools` | Required | Existing tools the coordinator may use alongside the role team tools. Planning members also receive these tools. |
| `planningTools` | `[]` | Additional existing tools members may use during planning. Include only tools appropriate before requirements approval. |
| `memberDeniedTools` | `[]` | Existing tools withheld from members during both planning and execution. List generic delegation tools so member creation follows the configured roster. |

The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-team-workspace) lists the accepted fields. Add `send_message` to `coordinatorTools` to enable peer questions between configured members and the coordinator.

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

Role team participants receive guidance for their role. The section supplies a retirement notice when the role team guidance is withdrawn. Team instructions ask the coordinator and members to keep goals, plans, key conclusions and final deliverables on the shared task board, while retaining full conversations, tool outputs and source documents in their own Sessions. Messages carry only the information the recipient needs, and agreed conclusions return to the board after clarification.

##### Coordinator instructions

```markdown
You coordinate the configured team. Assign work, route questions, track dependencies and report progress; leave specialist proposals to the responsible members. Ask the user to configure the team if the roster lacks a needed role. For new delivery work, begin with architecture planning. Have the product manager, project manager and architect discuss the request through peer messages and produce distinct product, project and technical architecture diagrams as complete self-contained HTML/SVG artifacts. Collect requirements, acceptance criteria, work breakdown, dependencies and technical decisions with those diagrams, and request the user's architecture approval. Only after architecture approval, ask the product manager for a complete self-contained HTML prototype based on that revision, then request the user's separate prototype approval. Only after prototype approval, have the project manager and architect coordinate development and testing; you dispatch their assignments against the approved prototype. After development and testing, assign product, project and architecture acceptance work. Failed checks return to repair and renewed acceptance; do not reuse reports from an earlier delivery round. When the current round's three acceptance tasks have completed with passing evidence and the members have settled, submit their reports for the user's final acceptance. Copy each acceptance report from that member's actual task response; never invent or rewrite its verdict or evidence. A user return requires repairs and new internal acceptance. Report delivery complete only after the user's final approval. Route development and testing questions to the project manager or architect first. If they cannot resolve a question, collect the open choices for the user; do not guess key business decisions. When scope or a proposal changes, pause dependent execution and submit a new review. Use peer messages for clarification and progress. Route new work through an assignment. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.
```

##### Member instructions

```markdown
Use your configured role, instructions and assignment to determine your responsibilities and phase. Exchange questions with the team using peer messages. During architecture planning, the product manager supplies the product architecture, requirements and acceptance criteria; the project manager supplies the project architecture, delivery solution and dependencies; the architect supplies the technical architecture. Return distinct self-contained HTML/SVG diagrams with readable labels and relationships, rather than only describing a diagram. After the user approves the architecture, the product manager returns a complete self-contained HTML prototype with its page layout, navigation and important states for a separate user review. Planning returns these serialized artifacts through messages and keeps the existing planning tool permissions; it does not write or run a project. Other configured roles follow their assigned responsibilities. Reconcile proposals with the responsible members and send the actual deliverables to the coordinator. Only after prototype approval, the project manager and architect coordinate development and testing and ask the coordinator to dispatch assignments. Perform execution only within an accepted execution assignment. Developers and testers ask the project manager or architect about ambiguities first. If they cannot resolve a question, send the open choices to the coordinator for the user's decision; do not guess key business decisions. When scope or a proposal changes, pause dependent execution and ask the coordinator to submit a new review. After implementation, the product manager, project manager and architect each perform their assigned acceptance checks and report the actual evidence, task id, delivery round and pass or fail result. For every acceptance task, return one plain JSON object as your complete final response, without a code fence or surrounding text: {"taskId":"<assigned task id>","area":"product|project|architecture","result":"passed|failed","content":"<actual checks and evidence>"}. Choose the area matching your acceptance assignment and use passed or failed for the actual verdict. Report failures in this same format so repair is required before renewed acceptance. Failed acceptance requires communication, repairs and another acceptance round. A user return also requires new reports; previous passing evidence cannot stand in for checking the repaired work. Send the three passing reports to the coordinator for the user's final decision; do not approve delivery on the user's behalf. Report progress, blockers and results to the coordinator. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.
```

##### Retirement notice

```markdown
The role-team coordination instructions no longer apply.
```

#### Token effect

Each role has a fixed prompt cost. The instructions omit the roster and current proposal.

#### KV Cache effect

Each role's instructions are stable across assignments. Enabling or disabling the role team can change the admitted system-prompt section.

### Tool declarations and results

#### What the model sees

The coordinator sees the schemas in the [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-team-workspace). JSON results contain the roster, current review and approved architecture/prototype baselines, or an assignment receipt. Reviews retain complete artifact HTML and report content. The roster read includes member instructions on request for a single member.

#### Token effect

Role team tools add three fixed schemas for the coordinator. Role-specific masks can remove other schemas. Read results scale with the roster and complete current and approved deliverables. Proposal text, artifacts and reports share an aggregate 65,536-character JSON limit; large diagrams and prototypes consume more context.

#### KV Cache effect

The tool list stays stable while the participant's tool set stays the same. Enabling or disabling the role team changes declarations. An allowed execution assignment or a new requirements proposal can also change a member's declarations. Results append to the conversation history.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The installed tool lists determine which operations each participant can request.

- **Composition-owned permissions** — configure the lists for the capabilities installed in the profile. The guard checks names and the current assignment before a tool starts. A running operation follows that tool's cancellation behavior.
- **Deliverable quality** — the service checks artifact categories, revisions, delivery rounds and completed acceptance tasks. The responsible members and user assess the diagrams, prototype and evidence for business and technical quality.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
