---
description: "Configure a role team, review requirements, and follow work across member Sessions."
kind: "package-reference"
---

# @deepseek-ai/dsh-team-workspace

English | [中文](README.zh.md)

## Summary

A root Session coordinates manually configured members. Give each member a name, role, instructions and initial model, with optional private skills and MCP services. Members retain shared capabilities and have distinct identities even when their roles match. A member's first assignment starts its continuable Session. Later assignments use that Session's current model.

## Table of Contents

- [Profile defaults](#profile-defaults)
- [Member resources](#member-resources)
- [Requirements and assignments](#requirements-and-assignments)
- [Activity](#activity)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="profile-defaults"></a>
## Profile defaults

The Web profile can use one default roster for new root Sessions. Configure it in [Team management](../../client/ui-team-workspace/README.md#use-this-package) in the left navigation. The Host `team-workspace` row has volatile `enabled` and `members` fields. The defaults are `false` and an empty list. Each member has a stable identity, name, role, instructions and a model, plus an optional description. Member `enabled` defaults to `true`; disabled members cannot receive assignments. An enabled roster must contain an enabled member, and identities must be unique.

The Host records the enabled roster in `workspace-team/configure` before the first model request of a new standalone root Session. Child, forked and restored Sessions keep their own configuration. Clear operations and compaction do not apply the default. Changes to the profile apply to later new Sessions. A reused empty conversation can copy the roster explicitly through the Session configuration operation.

A member model can independently select `reasoningEffort` and `contextBudget.contextWindow`. Omission uses that member model's default rather than the coordinator's explicit context budget. The member output cap also uses its model default rather than the coordinator's explicit output cap. The Host validates exact-model capacity and output reservation, and initial selection and cold resume preserve the member's budget. Members own separate Sessions, context budgets and compaction state; the default spawn provider copies neither coordinator nor peer histories. The shared task board holds goals, plans, key conclusions and deliverables, while explicit messages clarify questions. User-facing activity history is not automatically injected into other members' model context.

<a id="member-resources"></a>
## Member resources

Each member's optional `capabilities` adds `skills` and `mcp` lists to inherited shared capabilities. The coordinator and other members do not receive these additions. Each resource has its own enable switch.

Import a skill ZIP with exactly one `SKILL.md`, either at the archive root or inside one enclosing directory. All files must belong to that skill directory. The UTF-8 `SKILL.md` requires YAML frontmatter with a name and description matching the saved skill. Each archive is limited to 1 MiB compressed; all saved skills for one member together are limited to 128 files and 1 MiB decoded. Unsafe relative paths, malformed base64, duplicate names and mismatched metadata are rejected.

For STDIO MCP, configure a command, a JSON argument array, a JSON environment map and an optional working directory. For HTTP MCP, configure an HTTP(S) URL and a JSON header map. Both use a timeout in milliseconds for startup and tool calls. Secret environment and header values use `${credential:REFERENCE}`; HTTP authorization can use `Bearer ${credential:REFERENCE}`. Configure the referenced value in Credentials. URLs must omit embedded credentials and sensitive query parameters. Secret values are resolved when the member starts, and resource snapshots retain their references.

Before the first activation, the Host saves an accepted resource snapshot for the child Session in the `team_member_capabilities` storage domain. Restarts use that snapshot. Once the child Session exists, later roster edits do not replace its resources. The awaited `agent/created` listener installs the existing skill filesystem and MCP plugins in the member's context before work starts. Disposal releases their connections and temporary skill files. Missing snapshots, unavailable services and startup failures stop member startup and report an error.

<a id="requirements-and-assignments"></a>
## Requirements and assignments

The coordinator dispatches work to configured members. In staged delivery, you approve or return the exact revision shown in Chat or Team at three points.

1. **Architecture.** The product manager, project manager and architect discuss the request and supply three diagrams showing product functions, project responsibilities and dependencies, and technical components. The review includes each author's roster identity and the complete, self-contained HTML/SVG for each diagram.
2. **Prototype.** After architecture approval, the product manager prepares a self-contained HTML prototype against that architecture revision. Preview the complete artifact before deciding. The existing interactive-preview preference controls whether the prototype can run scripts. Development and testing assignments require the approved prototype revision.
3. **Final acceptance.** Product, project and architecture reviewers report on their own completed acceptance tasks in the current delivery round. The coordinator submits the three passing reports after delivery tasks finish, dispatch outcomes are known and members settle. A failed check calls for repair and fresh reviews. Returning the final package starts a new round. Final approval closes delivery until a new architecture or prototype proposal.

The serialized proposal, including its explanation, artifacts, reports and references, can contain up to 65,536 characters. Decision feedback has a separate limit. Resubmitting architecture invalidates downstream approvals. Replacing a prototype suspends execution until you approve its replacement. Repairs after internal acceptance starts invalidate that round's reports.

For each acceptance task, the reviewer returns one JSON object as the final response. It contains the assigned `taskId`, the review `area` (`product`, `project` or `architecture`), a `result` of `passed` or `failed`, and the checks and evidence in `content`. A failed verdict on any acceptance task blocks that round's submission. The coordinator copies each passing reviewer's fields into the final proposal and adds their roster identity. The Host checks each report against the member's response for that assignment.

An existing team keeps its single requirements approval until its first staged assignment or proposal. Once the Session adopts staged delivery, begin with a fresh architecture approval. All readers of that Session must support the required adoption event. See the [role-team upgrade guide](../../../docs/upgrade-guide/v0.2.3-alpha.3/role-team-sessions/guide.md).

Configuration enables the existing [Team task board](../agent-team/README.md). Turning off Agent Teams suspends the role workspace. Disabling the role workspace leaves the shared task board available. Each dispatch checks blockers and records a request identity. Repeating an accepted request returns the same child and task. An incomplete dependency, busy member or exhausted provider capacity leaves the task pending on the board. Retry the same request when the blocker clears. The Session configuration operation can still edit a member until its child Session appears in the coordinator's catalog. Use the member conversation to change a started member's model. Stopping the team interrupts the coordinator and configured children while preserving their inboxes.

After an approved execution turn fails or is interrupted, send a new instruction in the member conversation to continue its existing task. The Host checks the approved revision, task owner and, for staged work, the delivery round when the member uses an execution tool. Peer messages and a repeated browser request cannot authorize a continuation.

<a id="activity"></a>
## Activity

The Host merges events from the root and configured child Sessions. Page entries carry the originating Session and sequence number. Public assistant text and peer message bodies retain up to 2,048 characters; peer messages identify the sender and recipient without relay headings or internal assignment envelopes. Reasoning and tool payloads are excluded from message entries. Source links open complete member conversations. `historyWindow` limits the number of raw events per page across all participants. A page may contain no displayable entries while an older page remains available.

<a id="model-experience"></a>
## Model Experience

### Assignments and decisions

#### What the model sees

The member receives its role, instructions, assignment text, task ID and `phase`. Prototype planning includes the approved architecture. Staged execution includes the approved prototype, `workKind` and `deliveryRound`. Enabled private skills and MCP tools remain subject to the member's assignment permissions. The coordinator receives a readable decision with the review revision and any feedback.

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
