---
description: "Configure a role team, review requirements, and follow work across member Sessions."
kind: "package-reference"
---

# @deepseek-ai/dsh-team-workspace

English | [中文](README.zh.md)

## Summary

The general manager coordinates company work in the root Session. Configure the manager's instructions, define departments and choose their heads, then give employees independent roles, models and resources. Use a saved BPMN process or ask the manager to propose one for your approval. A member's first assignment starts its continuable Session. Later assignments use that Session's current model.

## Table of Contents

- [Profile defaults](#profile-defaults)
- [Member resources](#member-resources)
- [Requirements and assignments](#requirements-and-assignments)
- [Company workflows](#company-workflows)
- [Activity](#activity)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="profile-defaults"></a>
## Profile defaults

Configure the default organization in [Team management](../../client/ui-team-workspace/README.md#use-this-package). The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-team-workspace) lists the `team-workspace` settings. A department has a stable identity, name and responsibilities. Choose a head from its enabled employees before dispatching department work. Reassign or clear the head before moving, disabling or deleting that employee. Move or unassign all members, including disabled ones, before deleting their department. An enabled organization requires at least one enabled member.

Before the first model request of a new standalone root Session, the Host saves the enabled roster, departments, manager and templates configured for the work. A reused empty conversation can copy the same defaults explicitly. Profile edits apply to future work. Existing work retains accepted instructions, resources and approvals. An explicit change of head inside an existing work Session revokes the former head's authority to issue new delegated assignments. Hand over a settled department task explicitly to preserve its scope and history.

Use optional `company` settings for shared working instructions and knowledge guidance. A `departmentProfiles` entry selects a configured department and adds professional instructions, knowledge guidance, acceptance criteria, private skills and MCP connections, and exact saved workflow versions. Knowledge guidance is text for coordination; private retrieval uses the employee's configured skills or MCP connections. Acceptance criteria guide checks without approving work for the user.

When adopting these defaults, the Host resolves the company, department and personal settings into the existing accepted roster. Company instructions apply to the manager and employees; department instructions and resources apply only to its employees. Personal resources override same-name department entries, including a disabled personal entry. Each employee keeps its own model, context budget and private resource instances. Department resource files and connection settings do not enter the public department directory. The author settings remain in the profile; saved work uses its resolved snapshot.

A member model can independently select `reasoningEffort` and `contextBudget.contextWindow`. Omission uses that member model's default rather than the coordinator's explicit context budget. The member output cap also uses its model default rather than the coordinator's explicit output cap. The Host validates exact-model capacity and output reservation, and initial selection and cold resume preserve the member's budget. Members own separate Sessions, context budgets and compaction state; the default spawn provider copies neither coordinator nor peer histories. The shared task board holds goals, plans, key conclusions and deliverables, while explicit messages clarify questions. User-facing activity history is not automatically injected into other members' model context.

<a id="member-resources"></a>
## Member resources

The general manager, department heads and employees use the plugins composed in their profile and preset. With the default spawn provider, a child inherits its parent's preset revision. Live Agents retain their revision when the preset changes. Context and compaction hooks registered in visible ancestor contexts also apply to members.

Each member's optional `capabilities` adds `skills` and `mcp` lists to inherited shared capabilities. The coordinator and other members do not receive these additions. Each resource has its own enable switch. An enabled private skill overrides a shared skill with the same name for that member.

A memory plugin controls its own storage, namespaces and sharing. Separate member Sessions do not automatically isolate a shared external database. Check the plugin's settings before relying on private member memory.

Import a skill ZIP with exactly one `SKILL.md`, either at the archive root or inside one enclosing directory. All files must belong to that skill directory. The UTF-8 `SKILL.md` requires YAML frontmatter with a name and description matching the saved skill. Each archive is limited to 1 MiB compressed; all saved skills for one member together are limited to 128 files and 1 MiB decoded. Unsafe relative paths, malformed base64, duplicate names and mismatched metadata are rejected.

For STDIO MCP, configure a command, a JSON argument array, a JSON environment map and an optional working directory. For HTTP MCP, configure an HTTP(S) URL and a JSON header map. Both use a timeout in milliseconds for startup and tool calls. Secret environment and header values use `${credential:REFERENCE}`; HTTP authorization can use `Bearer ${credential:REFERENCE}`. Configure the referenced value in Credentials. URLs must omit embedded credentials and sensitive query parameters. Secret values are resolved when the member starts, and resource snapshots retain their references.

Before the first activation, the Host saves an accepted resource snapshot for the child Session in the `team_member_capabilities` storage domain. Restarts use that snapshot. Once the child Session exists, later roster edits do not replace its resources. The awaited `agent/created` listener installs the existing skill filesystem and MCP plugins in the member's context before work starts. Disposal releases their connections and temporary skill files. Missing snapshots, unavailable services and startup failures stop member startup and report an error.

<a id="requirements-and-assignments"></a>
## Requirements and assignments

The manager dispatches department goals to their heads. A head can delegate to an enabled employee of their department within an accepted, in-progress parent task and its approved scope. The assignment records the real caller and parent task. A head can also perform their own authorized task, including in a one-person department. General reviews in Chat and Team show the proposed scope and complete static artifacts. Approve or return the exact displayed revision.

Software work uses the [coordination guidance](../tool-team-workspace/README.md#model-experience) to review requirements, UX/UI and the technical solution before development and QA. The members choose diagrams for the scale of the change and attach them to the relevant proposals. Work that already adopted staged software delivery continues to use the following three approvals.

1. **Architecture.** The responsible members discuss the request and prepare the architecture package. The review saves each artifact's roster author and its complete, self-contained HTML/SVG. Scoped proposals also save the scope and reason.
2. **Prototype.** After architecture approval, the product manager prepares a self-contained HTML prototype against that architecture revision. Preview the complete artifact before deciding. The existing interactive-preview preference controls whether the prototype can run scripts. Development and testing assignments require the approved prototype revision.
3. **Final acceptance.** Product, project and architecture reviewers report on their own completed acceptance tasks in the current delivery round. The coordinator submits the three passing reports after delivery tasks finish, dispatch outcomes are known and members settle. A failed check calls for repair and fresh reviews. Returning the final package starts a new round. Final approval closes delivery until a new architecture or prototype proposal.

The serialized proposal, including its scope, explanation, artifacts, reports and references, can contain up to 65,536 characters. Decision feedback has a separate limit. Resubmitting architecture invalidates downstream approvals. Replacing a prototype suspends execution until you approve its replacement. Repairs after internal acceptance starts invalidate that round's reports.

For each acceptance task, the reviewer returns one JSON object as the final response. It contains the assigned `taskId`, the review `area` (`product`, `project` or `architecture`), a `result` of `passed` or `failed`, and the checks and evidence in `content`. A failed verdict on any acceptance task blocks that round's submission. The coordinator copies each passing reviewer's fields into the final proposal and adds their roster identity. The Host checks each report against the member's response for that assignment.

An existing team keeps its single requirements approval until its first staged assignment or proposal. Once a Session adopts staged delivery, it requires a fresh architecture approval and continues to use the software stages. See the [company Sessions upgrade guide](../../../docs/upgrade-guide/v0.2.3-alpha.4/company-sessions/guide.md) for reader requirements and existing review records.

Configuration enables the existing [Team task board](../agent-team/README.md). Turning off Agent Teams suspends the role workspace. Disabling the role workspace leaves the shared task board available. Each dispatch checks blockers and records a request identity. Repeating an accepted request returns the same child and task. An incomplete dependency, busy member or exhausted provider capacity leaves the task pending on the board. Retry the same request when the blocker clears. The Session configuration operation can still edit a member until its child Session appears in the coordinator's catalog. Use the member conversation to change a started member's model. Stopping the team interrupts the coordinator and configured children while preserving their inboxes.

After an approved execution turn fails or is interrupted, send a new instruction in the member conversation to continue its existing task. The Host checks the approved revision, task owner and, for staged work, the delivery round when the member uses an execution tool. Peer messages and a repeated browser request cannot authorize a continuation.

<a id="company-workflows"></a>
## Company workflows

Use a BPMN template from Team management or ask the general manager to propose a workflow for the goal. Both paths save the exact process version and its graph in the work Session. Review and start the plan to authorize eligible work. When a task requires confirmation, its completed work and evidence appear in the main conversation. Only your decision can release the next dependent activities. Any review gates already adopted by the Session still apply.

Successful member settlement, coordinator turn completion and root Session resume reconcile a running workflow against its completed assigned tasks and recorded output. `advanceWorkflow` also provides explicit reconciliation. A work node requiring confirmation retains its evidence for the user's `decideNode` decision; ordinary work may advance without another model tool call. Reconciliation does not start proposals, resume returned workflows, invent conditional facts or approve human activities. A global `requestReview` without `workflowChange` is rejected with `TEAM_WORKSPACE_WORKFLOW_NODE_REVIEW_REQUIRED` while the workflow is `running` or `returned`; rejection saves no review. Work without a workflow, or with a `proposed` or `completed` workflow, retains the ordinary global-review path.

Before publishing reconciled progress, the Host saves a required `workspace-team/process-prepared` record containing the target and task versions, confirms durability, and checks the evidence again. A failed first checkpoint leaves the displayed workflow unchanged and can be retried. If only the prepared decision survives a restart, the Host verifies it before publishing. A failure writing the later notification reports that the recoverable decision was saved. Upgrade readers before using these records; see the [company Sessions guide](../../../docs/upgrade-guide/v0.2.3-alpha.4/company-sessions/guide.md).

Only a real change to the accepted scope or plan uses `requestReview` with `workflowChange: { instanceId, attempt }` and a nonempty `scope.reason`. Copy the current running or returned instance and attempt from the workspace state. Stale or inactive references are rejected. The declaration validates this request and is omitted from the saved review. A pending scope-change review returns a running process for reconsideration; approving that review does not confirm a node or restart the process.

Processes support start and end events, agent tasks, and exclusive and parallel splits and joins. Configure result confirmation on the task. Imported templates may also contain separate human approval activities. Conditional branches compare named values recorded in the current attempt. Agent activity completion uses settled tasks and recorded work evidence. A parallel join waits for every selected branch. Unsupported BPMN elements and invalid paths are rejected before execution.

When returning a result, choose the task under review or a completed predecessor for rework. This records a new attempt, resets the affected path and pauses it for your confirmation. A recovered Session retains the accepted version, activity states and task identities. Settle affected work before replacing a plan or handing over a task. Previously completed work and external effects remain in the record.

An already returned process stays returned after an upgrade or a global review decision. Inspect its recorded state, settle affected assignments and let the user explicitly resume it through `startWorkflow`. A general requirements or PRD approval supplies neither missing task completion nor node confirmation. See the [workflow review upgrade guide](../../../docs/upgrade-guide/v0.2.3-alpha.4/workflow-node-reviews/guide.md) for existing callers and review records.

If a provider failure prevents a member from finishing, change that member's model through its conversation before assigning more work. The user's `retireWorkflowTask` command can discard an unfinished accepted task from an earlier attempt of the current returned workflow. It requires the displayed workspace revision, workflow instance and attempt, and task revision. Task retirement preserves the deleted record and existing outputs; it does not complete the work, approve a result or resume the workflow. Inspect department-head and delegated tasks separately, then explicitly resume and issue new assignments for the current attempt. The [task board](../agent-team/README.md#shared-task-board) owns the owner, inactivity and dependency checks. A `TEAM_TASK_PERSISTENCE_UNCONFIRMED` failure means the tombstone may already be visible with unknown durability: stop dependent actions and inspect the task before retrying.

The published `workflowAssignments` view links accepted tasks of the current workflow to their member, Session, original attempt and optional parent task. It derives these associations from the existing assignment state without storing another copy in the checkpoint or adding a Session event. Task details, revisions and deletion state come from the `agentTeam` projection.

<a id="activity"></a>
## Activity

The Host merges events from the root and configured child Sessions. Page entries carry the originating Session and sequence number. Public assistant text and peer message bodies retain up to 2,048 characters; peer messages identify the sender and recipient without relay headings or internal assignment envelopes. Reasoning and tool payloads are excluded from message entries. Source links open complete member conversations. `historyWindow` limits the number of raw events per page across all participants. A page may contain no displayable entries while an older page remains available.

<a id="model-experience"></a>
## Model Experience

### Assignments and decisions

#### What the model sees

The manager's custom instructions come from the accepted Session settings. A member receives its role, instructions, assignment, task ID and `phase`, plus department responsibilities when assigned to one. Workflow dispatch also records the instance, node, attempt and actual dispatching Session. Prototype planning includes the approved architecture. Staged execution includes the approved prototype, `workKind` and `deliveryRound`. Enabled private skills and MCP tools remain subject to assignment permissions. Avatar images stay outside model context.

#### Token effect

Assignment length depends on the member instructions, work description and requirements text. Private skills and MCP services add their normal discovery and tool declaration costs to that member. A decision adds one coordinator message.

#### KV Cache effect

These messages append to the recipient's existing conversation. Private resources can change the member's prompt and tool declarations. Changing the selected model can change the provider that serves the next request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Live history reads.** A page bounds the events inspected for display. When a live Session contributes new events, the Session query reader materializes its current log on first access. An unchanged source needs only its cursor.

- **Restoring member resources.** Keep the profile's storage-domain data and referenced Credentials when moving or restoring member Sessions. The Session log alone does not replace the accepted resource snapshot. Missing snapshot storage blocks startup.

- **Unconfirmed delivery.** An interrupted cross-Session delivery can leave its outcome unconfirmed. The coordinator receives an error and the service withholds further assignments to that member to prevent duplicate execution. If the root log shows no task creation after a reservation, retrying the same request resumes it. For an ambiguous outcome, inspect the task board and member conversation, then release the request from the member controls. Releasing retires the request identity and preserves its history.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

When changing dispatch authorization, check both the first request's tool schemas and an attempted tool execution from the member's preceding turn. The loop captures schemas before it commits the newly claimed messages.

</details>
