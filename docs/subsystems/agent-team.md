# Agent Teams

English | [中文](agent-team.zh.md)

Types shared by the shared task board, model tools, and host adapters. The [task-board wait decision](../../.agents/notes/implemented/architecture/2026-10-19-team-task-board-inbox.md) owns coordination semantics; this page records durable and client-visible forms from [`packages/team/agent-team/src/types.ts`](../../packages/team/agent-team/src/types.ts).

## Identity and historical roster

`TeamId` brands the root `SessionId`; `TeamTaskId` uses `task-<n>`. `TeamMessageId` and roster records remain for historical decoding. The subagent runtime resolves the tree and discovers eligible task owners at arbitrary depth; historical roster entries grant no authority.

```ts type-equiv
/** Historical roster value written by earlier Team builds on every teammate lifecycle change. */
interface TeamMemberSnapshot {
  readonly id: SessionId
  readonly name: string
  readonly description: string
  readonly provider: string
  readonly context: 'fresh' | 'fork'
  readonly phase: TeamMemberPhase
  readonly error?: string
}
```

Historical records retain their recorded `provisioning`, `active`, or `failed` phase. Current turn activity belongs to ordinary subagent discovery and Session status, independently of task completion.

## Messages and historical mailbox

Members exchange ordinary [subagent messages](subagent.md), retaining the real sender Session id. Task changes do not end inbox waits, add inbox messages, or start idle agents. Send an explicit message when an agent needs to act on a task update. The following historical mailbox types remain readable; Team never delivers their pending records.

```ts type-equiv
/** One peer message recorded by the historical Team mailbox. */
interface TeamMessageSnapshot {
  readonly id: TeamMessageId
  readonly senderId: SessionId
  readonly senderName: string
  readonly targetId: SessionId
  readonly content: ContentBlock[]
}
```

Historical `team-message` sources retain the old message id and sender attribution; the client uses them for the message title and icon.

```ts type-equiv
/** Source recorded by a target Session for one historical Team mailbox delivery. */
interface TeamMessageSource {
  readonly kind: 'team-message'
  readonly teamId: TeamId
  readonly messageId: TeamMessageId
  readonly senderId: SessionId
  readonly senderName: string
}
```

## Shared task DAG

Every task event stores a complete snapshot. `revision` is the compare-and-set value and increments by one per mutation. `blockedBy` edges must name non-deleted tasks and keep the graph acyclic. `writeScopes` are normalized advisory path prefixes rather than locks.

```ts type-equiv
/** Whole durable task snapshot; every mutation increments {@link revision}. */
interface TeamTaskSnapshot {
  readonly id: TeamTaskId
  readonly revision: number
  readonly subject: string
  readonly description: string
  readonly status: TeamTaskStatus
  readonly ownerId?: SessionId
  /** Immutable agent path captured at assignment; absent on unnamed historical owners. */
  readonly ownerName?: string
  readonly blockedBy: TeamTaskId[]
  readonly writeScopes: string[]
}
```

`pending` is unstarted or released, `in_progress` carries an owner, `completed` satisfies blockers, and `deleted` is a retained tombstone. Views expose `ownerId`, readiness, and advisory write-scope overlap without changing the durable snapshot.

<a id="web-projection"></a>

## Web projection

`agentTeam.enabled` exposes the root Session’s saved selection. New Sessions default to false; `team/mode` records explicit selections. Historical tasks imply enabled until an explicit selection. Only the root can call `setEnabled`; descendants share that mode. The Web menu calls the same method through `remote.agentTeams.setEnabled`, with the root Session id resolved to its live Agent by the Gateway. Mode writes take effect before awaiting persistence. The Team tool provider updates the tree's tools from the logged selection; prompt providers read the selection when evaluated. Task mutations check the current mode when their queued operation starts; admitted mutations may finish. Mode changes do not end inbox waits. A failed flush leaves the appended selection active; retrying the same selection flushes it without a duplicate event.

The root Session publishes non-deleted task views through `SessionProjectionMap.agentTeam`. `failure` reports a rejected persisted task or mode record beside the last valid state. Historical roster and mailbox records are not projected. Views identify every owner by its Session id; the task panel and task tools display the owner's agent name, or the Session id when the owner has no name.

```ts type-equiv
/** Runtime-enriched task view returned to tools and hosts. */
interface TeamTaskView {
  readonly id: TeamTaskId
  readonly revision: number
  readonly subject: string
  readonly description: string
  readonly status: TeamTaskStatus
  readonly blockedBy: TeamTaskId[]
  readonly writeScopes: string[]
  readonly ownerId?: SessionId
  /** Immutable agent path captured at assignment; absent on unnamed historical owners. */
  readonly ownerName?: string
  readonly ready: boolean
  readonly writeScopeWarnings: string[]
}
```

```ts type-equiv
/**
 * Durable Team state published to browser clients through the Lead Session's
 * `agentTeam` projection. `failure` names the first rejected persisted Team
 * record; tasks then stay at the last valid state.
 */
interface TeamProjection {
  readonly enabled: boolean
  readonly tasks: TeamTaskView[]
  readonly failure?: string
}
```

## Role workspace

The Web bundle also mounts [`teamWorkspace`](../../packages/team/team-workspace/README.md). `TeamMemberId` identifies a manually configured member independently of the member's free-text role. `TeamMemberConfig` contains the name, role, instructions and initial `ModelSelection`, with optional `description`, `enabled` and `capabilities`. Missing member `enabled` means true. `TeamWorkspaceMember.sessionId` reserves the continuable conversation identity on first dispatch; `started` becomes true when the parent catalog confirms actual creation. Waiting members remain editable and have no conversation link before creation. `TeamWorkspaceView` publishes `enabled`, a compare-and-set `revision`, `members`, the current `review` and any rejected-record `failure` through `SessionProjectionMap.teamWorkspace`.

`TeamDepartmentConfig` associates a stable `TeamDepartmentId` with its name, responsibilities and optional enabled head. `TeamEmployeeConfig` can reference the department through `departmentId`. `TeamProfileSettings` groups employees, departments, the manager and versioned BPMN templates for revisioned settings operations. `workspace-team/management` records the accepted settings when the Session uses management features. Earlier organization records remain readable. `TeamWorkspaceView` exposes accepted settings and current process state. The [team service](../../packages/team/team-workspace/README.md#profile-defaults) defines when profile defaults apply.

`TeamWorkflowTemplate` contains BPMN XML and an identity with a version. `ProposeTeamWorkflow` accepts that template or a generated graph. `StartTeamWorkflow` identifies the workspace revision and exact instance being accepted. `AdvanceTeamWorkflow` accepts named facts for an active attempt. A task with `reviewRequired` waits for a human decision after the service records the supporting `reviewTasks` and evidence. `DecideTeamWorkflowNode` identifies the exact attempt and activity and records the owner's decision. Confirmation checks the task revisions captured with the evidence. `workspace-team/process` records the instance, its graph and activity state. Assignment checkpoints bind delegated work to the actual caller, parent task and relevant process attempt.

`TeamManagerConfig` and `TeamEmployeeConfig` can carry an `ImageAttachmentRef`. Avatar admission uses the attachment service and stores metadata in the `team_avatars` per-record storage domain, version 1. The profile read verifies the current profile reference. Session avatar reads require an authorized root and a reference recorded for that root. Both Remotes return an object with verified image bytes in `data`. See the [attachment reference](attachment.md) for the image representation.

`MemberCapabilities` contains `skills` and `mcp` lists. A `MemberSkill` stores `name`, `description`, `enabled` and relative-path/base64 `files`. A `MemberMcp` stores `name`, `enabled`, `transport`, `command`, `args`, `env`, `cwd`, `url`, `headers` and `timeoutMs`; `env` and `headers` contain JSON-encoded string maps. Credential references remain unexpanded in these definitions. The [member resource reference](../../packages/team/team-workspace/README.md#member-resources) owns validation limits and configuration guidance.

Session separation preserves each member's conversation and compaction state while profile and preset plugins follow their existing inheritance rules. The [member resource reference](../../packages/team/team-workspace/README.md#member-resources) defines preset lifetime and plugin-owned memory sharing; the [team tool configuration](../../packages/team/tool-team-workspace/README.md#use-this-package) defines exact-name permissions for tools registered before or after team initialization.

The required `workspace-team/capabilities` event carries `memberId` and `capabilities`. The root writes it before a roster containing the additional member fields; a new child writes it before execution. Accepted child resources are keyed by Session identity in the `team_member_capabilities` storage domain. Existing child Sessions retain their accepted snapshot. Older readers that do not know the event reject the Session. Runtime assembly uses the serial `agent/created` event and member context without replacing inherited shared capabilities.

`ConfigureTeamRequest` replaces the roster and any supplied departments at `expectedRevision`. `RequestTeamReview` supplies the proposal and workspace revision. `DecideTeamReview` contains both the workspace and review revisions, an `approve` or `request_changes` decision, and optional feedback. The `TeamReviewView` union exposes historical reviews and scoped reviews saved in the required `workspace-team/deliverable-review` event. Its `status` is `pending`, `approved` or `changes-requested`. Only the user Remote records a decision. `DispatchTeamRequest` identifies the member and idempotent request, describes the assignment and selects `planning` or `execution`. Execution also requires the exact approved `reviewRevision`. Dependencies and advisory write scopes use the shared task board. `TeamDispatchReceipt` returns the request, member, child Session and task identities. An unresolved checkpoint exposes `TeamWorkspaceMember.recoveryRequestId`. The user supplies its request identity and current workspace revision through `ReleaseTeamAssignment` after inspecting the task and member conversation. Releasing retires that request without redelivering or deleting its history.

`RetireTeamWorkflowTask` identifies the displayed workspace revision, returned workflow instance and attempt, plus the old task and its revision. `RetireTeamTaskRequest` carries the task, revision and original owner for the task board's atomic stopped-owner check. `TeamWorkspaceView.workflowAssignments` contains derived `TeamWorkflowAssignment` values with member, Session, task, optional parent task and original attempt; task details remain in `agentTeam`. Retirement writes an existing deletion tombstone and leaves the workflow returned. The [recovery reference](../../packages/team/team-workspace/README.md) defines failures and explicit resumption.

`TeamHistoryRequest.before` and `.after` hold exclusive event offsets keyed by source Session. `TeamHistoryPage` returns newest-first `entries`, continuation `before`, observed `heads` and `hasMore`. Each `TeamActivityEntry` retains `sourceSessionId`, `seq`, `time`, a message/task/execution/review/assignment/organization kind, bounded text and applicable sender, recipient, phase or execution state. The response inspects a configured event budget; Session observation owns log preparation. Open the member conversation for streamed assistant text, tool output and deliverables.

## Replay

The `agentTeam` projection replays task records selected by `TeamId` and the Session’s own mode selections. Subagent discovery owns current tree membership and ignores inherited catalog authority. Session event `seq` and `time` own ordering and timing. Committed durable generations are preserved. The [package README](../../packages/team/agent-team/README.md) defines task operations and limits.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxagentteams--teamservice"></a>

### `ctx.agentTeams` — `TeamService`

Agent Teams service backed by the exact live Lead Session log.

```ts cordis-catalog
/**
 * Read the Team selection shared by the caller's subagent tree.
 * @param caller - exact live root or descendant.
 * @returns whether Team tools and guidance are enabled.
 */
isEnabled(caller: Agent): boolean

/**
 * Save a root Session's Team selection without stopping children or deleting tasks.
 * The selection takes effect before awaiting persistence. The Team tool provider updates the
 * tree's tools from the logged selection; prompt providers read the selection when evaluated. Task mutations
 * check the current mode when their queued operation starts; admitted operations finish.
 * @param agent - exact live root whose tree receives the selection.
 * @param enabled - selected Team mode.
 * @param signal - cancellation checked before changing the selection.
 * @returns fulfillment after the selection flushes.
 * @throws when called by a descendant or persistence fails. An appended selection remains active;
 * retrying the same selection flushes without a duplicate event.
 */
@Remote async setEnabled(agent: Agent, enabled: boolean, signal?: AbortSignal): Promise<void>

/**
 * Create one unowned pending task in the Team Lead log.
 * @param caller - exact live Team member creating the task.
 * @param request - task text, blockers, and advisory write scopes.
 * @param signal - cancellation before the task event is appended; omitted means no cancellation.
 * @returns the revision-one task view.
 * @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED when the task is visible but durability is unknown; read it before retrying.
 */
async createTask(caller: Agent, request: CreateTeamTaskRequest, signal?: AbortSignal): Promise<TeamTaskView>

/**
 * Return one task, including a deleted tombstone.
 * @param caller - exact live Team member reading the task.
 * @param id - Team-local task identity.
 * @returns the latest task value and derived readiness diagnostics.
 */
getTask(caller: Agent, id: TeamTaskId): TeamTaskView

/**
 * List current non-deleted tasks in numeric creation order.
 * @param caller - exact live Team member reading the board.
 * @returns detached current task views.
 */
listTasks(caller: Agent): TeamTaskView[]

/**
 * Compare-and-set one authorized task transition.
 * @param caller - exact live Team member authorizing the mutation.
 * @param request - task identity, expected revision, action, and action fields.
 * @param signal - cancellation before the task event is appended; omitted means no cancellation.
 * @returns the committed next task revision.
 * @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED when the task is visible but durability is unknown; read it before retrying.
 */
async updateTask(caller: Agent, request: UpdateTeamTaskRequest, signal?: AbortSignal): Promise<TeamTaskView>

/**
 * Retire a stopped member's task for a trusted user command; this method is not a model tool or Remote.
 * @param caller - Exact live root authorized by the user-facing service.
 * @param request - Inspected task revision and original member owner.
 * @param signal - Cancellation before the tombstone is appended.
 * @returns Deleted task after its persistence barrier completes.
 * @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED when the tombstone is visible but durability is unknown.
 */
async retireTaskByUser(caller: Agent, request: RetireTeamTaskRequest, signal?: AbortSignal): Promise<TeamTaskView>
```

Types: [Agent](core.md)

Source: [`packages/team/agent-team/src/index.ts`](../../packages/team/agent-team/src/index.ts)

<a id="ctxteamworkspace--teamworkspaceservice"></a>

### `ctx.teamWorkspace` — `TeamWorkspaceService`

Root-owned role team. Human configuration and decisions are routed by authenticated Agent Remotes.

```ts cordis-catalog
/**
 * Read the roster and exact review for the caller's team.
 * @param agent - Live coordinator or member.
 * @returns Detached workspace projection.
 */
getState(agent: Agent): TeamWorkspaceView

/**
 * Resolve the caller's live departmental delegation role.
 * @param agent - exact caller.
 * @returns Whether this member currently heads its department.
 */
isDepartmentHead(agent: Agent): boolean

/**
 * Check whether the current member assignment permits execution against the current approved proposal.
 * @param agent - Exact live member requesting a domain tool.
 * @returns Whether this member has an authorized execution assignment.
 */
canExecute(agent: Agent): boolean

/**
 * Select execution schemas before the loop commits the inputs claimed for its next request.
 * @param agent - Exact live member preparing a model step.
 * @returns Whether the member may advertise domain tools for its queued assignment.
 */
canOfferExecutionTools(agent: Agent): boolean

/**
 * Replace the unstarted roster and save the Team mode.
 * @param agent - User-authorized root Session.
 * @param request - Roster and expected workspace revision.
 * @param signal - Remote cancellation before publication.
 * @returns Updated workspace.
 */
@Remote async configure( agent: Agent, request: ConfigureTeamRequest, signal?: AbortSignal, ): Promise<TeamWorkspaceView>

/**
 * Submit a global proposal for user confirmation; accepted running or returned workflows use node task-evidence confirmations.
 * Changing accepted scope requires the exact running or returned attempt and scope.reason; rejection records no review.
 * @param agent - Live root coordinator.
 * @param request - New content, expected revision and an explicit workflowChange only for changed accepted scope.
 * @param signal - Cancellation before publication.
 * @returns Workspace containing the pending proposal.
 */
async requestReview( agent: Agent, request: RequestTeamReview, signal?: AbortSignal, ): Promise<TeamWorkspaceView>

/**
 * Record a human decision and notify the coordinator.
 * @param agent - User-authorized root Session.
 * @param request - Displayed revision, decision and optional feedback.
 * @param signal - Cancellation before publication.
 * @returns Workspace after the decision.
 */
@Remote async decideReview( agent: Agent, request: DecideTeamReview, signal?: AbortSignal, ): Promise<TeamWorkspaceView>

/**
 * Retire an ambiguous request after the user checks the task board and member conversation.
 * @param agent - User-authorized coordinator Session.
 * @param request - Displayed workspace revision and request identity.
 * @param signal - Cancellation before saving the acknowledgement.
 * @returns Workspace ready to accept a new request identity for this member.
 */
@Remote async releaseAssignment( agent: Agent, request: ReleaseTeamAssignment, signal?: AbortSignal, ): Promise<TeamWorkspaceView>

/**
 * Retire one stopped member task from an earlier attempt without approving or resuming its returned workflow.
 * @param agent - User-authorized live root coordinator.
 * @param request - Displayed workflow, workspace and task revisions.
 * @param signal - Cancellation before recording the task tombstone.
 * @returns Workspace with its workflow still returned; task updates publish through the task projection.
 * @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED when a visible tombstone has unconfirmed durability; inspect the task before further action.
 */
@Remote async retireWorkflowTask(agent: Agent, request: RetireTeamWorkflowTask, signal?: AbortSignal): Promise<TeamWorkspaceView>

/**
 * Interrupt the coordinator and its manually configured members without deleting their assignments.
 * @param agent - User-authorized root coordinator.
 * @param signal - Cancellation before issuing the interrupt.
 */
@Remote async stop(agent: Agent, signal?: AbortSignal): Promise<void>

/**
 * Read bounded real event windows from the coordinator and its configured children.
 * @param agent - User-authorized root Session.
 * @param request - Exclusive per-source page offsets.
 * @param signal - Cancellation during source observation.
 * @returns Newest-first activity with stable source identity.
 */
@Remote async history(agent: Agent, request: TeamHistoryRequest, signal?: AbortSignal): Promise<TeamHistoryPage>

/**
 * Admit a version for the synchronous profile-settings update.
 * @param template - proposed template from the editor.
 * @param signal - cancellation before caching the validated XML.
 */
@Remote async validateWorkflowTemplate(template: TeamWorkflowTemplate, signal?: AbortSignal): Promise<void>

/**
 * Propose the exact XML version shown on the manager's canvas.
 * @param agent - root coordinator.
 * @param request - bounded automatic graph or manual BPMN template.
 * @param signal - cancellation before saving the proposal.
 * @returns Workspace with a pending plan.
 */
@Remote async proposeWorkflow(agent: Agent, request: ProposeTeamWorkflow, signal?: AbortSignal): Promise<TeamWorkspaceView>

/**
 * Accept the displayed instance as the real user, retaining previously adopted review gates.
 * @param agent - user-authorized root.
 * @param request - exact instance and workspace revision.
 * @param signal - cancellation before saving the decision.
 * @returns Workspace with the approved process attempt.
 */
@Remote async startWorkflow(agent: Agent, request: StartTeamWorkflow, signal?: AbortSignal): Promise<TeamWorkspaceView>

/**
 * Decide a ready human activity and record a new attempt on return.
 * @param agent - user-authorized root.
 * @param request - exact attempt, activity and decision.
 * @param signal - cancellation before publication.
 * @returns Workspace with the recorded decision.
 */
@Remote async decideNode(agent: Agent, request: DecideTeamWorkflowNode, signal?: AbortSignal): Promise<TeamWorkspaceView>

/**
 * Advance ready agent activities using their completed board tasks and recorded member output.
 * @param agent - exact root coordinator.
 * @param request - displayed attempt and immutable named routing facts.
 * @param signal - cancellation while reading evidence.
 * @returns Current workflow progress.
 */
async advanceWorkflow(agent: Agent, request: AdvanceTeamWorkflow, signal?: AbortSignal): Promise<TeamWorkspaceView>

/**
 * Deliver a planning or approved execution assignment exactly once per request identity.
 * @param actor - Exact live coordinator or department head.
 * @param request - Member assignment, idempotency identity and applicable approved revision.
 * @param signal - Cancellation before cross-Session delivery.
 * @returns Accepted assignment and child Session identities.
 */
async dispatch( actor: Agent, request: DispatchTeamRequest, signal?: AbortSignal, ): Promise<TeamDispatchReceipt>

/**
 * Admit an image for later selection in the profile Settings form.
 * @param request - Canonical base64 image and declared media type.
 * @param signal - Caller cancellation.
 * @returns The normalized attachment reference to save through Settings.
 */
@Remote uploadAvatar(request: EncodedImageAttachment, signal: AbortSignal): Promise<ImageAttachmentRef>

/**
 * Read a current profile avatar by its attachment ID.
 * @param attachmentId - Reference ID cited by the current profile Settings roster.
 * @param signal - Caller cancellation.
 * @returns Verified image bytes in the binary response's `data` field.
 */
@Remote readAvatar(attachmentId: AttachmentId, signal: AbortSignal): Promise<{ readonly data: Uint8Array }>

/**
 * Read an avatar from any accepted organization snapshot of the authorized root.
 * @param sessionId - Root Session whose history the caller may read.
 * @param attachmentId - Reference ID cited by that Session.
 * @param signal - Caller cancellation.
 * @returns Verified image bytes in the binary response's `data` field.
 */
@Remote({ resources: { session: sessionId => [sessionId] } }) readSessionAvatar(sessionId: SessionId, attachmentId: AttachmentId, signal: AbortSignal): Promise<{ readonly data: Uint8Array }>
```

Types: [Agent](core.md) · [AttachmentId](attachment.md) · [EncodedImageAttachment](attachment.md) · [ImageAttachmentRef](attachment.md) · [SessionId](core.md)

Source: [`packages/team/team-workspace/src/index.ts`](../../packages/team/team-workspace/src/index.ts)
<!-- END GENERATED cordis-surface -->
