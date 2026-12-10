# Agent Teams

[English](agent-team.md) | 中文

共享任务板、模型工具和 host 适配器共享的类型。[任务板等待决策](../../.agents/notes/implemented/architecture/2026-10-19-team-task-board-inbox.zh.md)负责协调语义；本页记录 [`packages/team/agent-team/src/types.ts`](../../packages/team/agent-team/src/types.ts) 中的持久化和客户端可见形式。

## 身份与历史名册

`TeamId` 品牌化根 `SessionId`；`TeamTaskId` 使用 `task-<n>`。`TeamMessageId` 和名册记录为历史解码保留。subagent 运行时解析树，并发现任意深度的有效任务所有者；历史名册条目不授予权限。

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

历史记录保留其记录的 `provisioning`、`active` 或 `failed` 阶段。当前轮次活动属于普通 subagent 发现和 Session 状态，与任务完成相互独立。

## 消息与历史 mailbox

成员交换普通 [subagent 消息](subagent.zh.md)，保留真实发送方 Session id。任务变更不会结束收件箱等待、添加收件箱消息或启动空闲 agent。需要 agent 处理任务更新时，发送明确消息。下列历史邮箱类型保持可读；Team 绝不投递其待处理记录。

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

历史 `team-message` source 保留旧消息 id 与发送者归属；客户端用它们展示消息标题和图标。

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

## 共享任务 DAG

每条 task event 都存储完整快照。`revision` 是 compare-and-set 值，每次变更递增 1。`blockedBy` edge 必须指向未删除任务，并维持无环图。`writeScopes` 是规范化的提示性路径前缀，不是锁。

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

`pending` 表示未开始或已释放，`in_progress` 携带负责人，`completed` 满足依赖，`deleted` 是保留的墓碑记录。视图提供 `ownerId`、就绪性和写入范围重叠提示，不改变持久快照。

<a id="web-projection"></a>

## Web 投影

`agentTeam.enabled` 提供根 Session 保存的选择。新 Session 默认为 false；`team/mode` 记录显式选择。历史任务在显式选择前视为开启。仅根可调用 `setEnabled`；后代共享该模式。Web 菜单通过 `remote.agentTeams.setEnabled` 调用同一方法，Gateway 将根 Session id 解析为其存活 Agent。模式写入先立即生效，再等待刷盘。Team 工具提供方依据已记录的选择更新整棵树的工具；提示词提供方在求值时读取选择。任务修改在排队操作开始时检查当前模式；已获准的修改可继续完成。模式变更不会结束收件箱等待。刷盘失败时已追加的选择仍然生效；重试相同选择会再次刷盘，不重复追加事件。

根 Session 通过 `SessionProjectionMap.agentTeam` 发布未删除任务视图。`failure` 在最后有效状态旁报告被拒绝的持久化任务或模式记录。历史名册与邮箱记录不参与投影。视图以 Session id 标识每个负责人；任务面板和任务工具显示负责人的 agent 名称，负责人没有名称时显示其 Session id。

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

## 角色工作区

Web bundle 同时加载 [`teamWorkspace`](../../packages/team/team-workspace/README.zh.md)。`TeamMemberId` 标识手动配置的成员，与成员自由填写的角色无关。`TeamMemberConfig` 包含名称、角色、指令和初始 `ModelSelection`，以及可选的 `description`、`enabled` 和 `capabilities`。成员的 `enabled` 缺失时表示 true。`TeamWorkspaceMember.sessionId` 在首次派发时预留可继续会话的标识；父级目录确认实际创建后，`started` 才为 true。等待中的成员仍可编辑，实际创建前不提供会话链接。`TeamWorkspaceView` 通过 `SessionProjectionMap.teamWorkspace` 发布 `enabled`、用于比较并更新的 `revision`、`members`、当前 `review` 和被拒绝记录的 `failure`。

`TeamDepartmentConfig` 将稳定的 `TeamDepartmentId` 与部门名称、职责和可选的已启用负责人关联。`TeamEmployeeConfig` 可通过 `departmentId` 引用该部门。`TeamProfileSettings` 为带版本的设置操作提供员工、部门、总经理与版本化 BPMN 模板。会话使用管理功能时，`workspace-team/management` 记录已接受的设置。历史组织记录仍可读取。`TeamWorkspaceView` 展示已接受的设置和当前流程状态。[团队服务](../../packages/team/team-workspace/README.zh.md#profile-defaults)定义 profile 默认设置的应用条件。

`TeamWorkflowTemplate` 保存 BPMN XML、标识和版本。`ProposeTeamWorkflow` 接收该模板或自动生成的图。`StartTeamWorkflow` 指定工作区版本和确切要接受的实例。`AdvanceTeamWorkflow` 接收当前尝试中的具名事实。配置 `reviewRequired` 的任务在服务记录证据与相应 `reviewTasks` 后等待人工决定。`DecideTeamWorkflowNode` 标识确切的尝试与活动，并记录老板决定。确认时核对与证据一同保存的任务版本。`workspace-team/process` 记录实例、流程图与活动状态。派单检查点将委托绑定到真实调用者、父任务与对应流程尝试。

`TeamManagerConfig` 与 `TeamEmployeeConfig` 可保存 `ImageAttachmentRef`。头像接收复用附件服务，元数据保存在版本为 1、逐记录布局的 `team_avatars` 存储域。读取 profile 头像时核对当前 profile 引用。按会话读取头像时，需要有权读取的根会话，且头像引用已记录在该根会话中。两个 Remote 都返回对象，`data` 包含校验后的图片字节。图片表示见[附件参考](attachment.zh.md)。

`MemberCapabilities` 包含 `skills` 和 `mcp` 列表。`MemberSkill` 保存 `name`、`description`、`enabled` 及以相对路径和 base64 表示的 `files`。`MemberMcp` 保存 `name`、`enabled`、`transport`、`command`、`args`、`env`、`cwd`、`url`、`headers` 和 `timeoutMs`；`env` 与 `headers` 包含 JSON 编码的字符串映射。这些定义中的凭据引用保持未展开状态。[成员资源参考](../../packages/team/team-workspace/README.zh.md#member-resources)负责校验限制与配置指引。

独立 Session 保留各成员的对话与压缩状态，profile 和预设插件则遵循既有继承规则。[成员资源参考](../../packages/team/team-workspace/README.zh.md#member-resources)定义预设生命周期与插件负责的记忆共享；[团队工具配置](../../packages/team/tool-team-workspace/README.zh.md#use-this-package)定义团队初始化前后注册工具的确切名称权限。

必需的 `workspace-team/capabilities` 事件携带 `memberId` 和 `capabilities`。根会话在写入含新增成员字段的名单前记录该事件；新子会话在执行前记录该事件。已接受的子会话资源按 Session 标识保存在 `team_member_capabilities` 存储域中。已有子 Session 保留各自已接受的快照。不认识该事件的旧读取方会拒绝读取 Session。运行时装配使用串行 `agent/created` 事件与成员上下文，不替换继承的公共能力。

`ConfigureTeamRequest` 按 `expectedRevision` 替换名册及传入的部门。`RequestTeamReview` 提供提案和工作区版本。`DecideTeamReview` 同时包含工作区版本与评审版本、`approve` 或 `request_changes` 决定，以及可选反馈。`TeamReviewView` 联合类型展示历史评审及必需事件 `workspace-team/deliverable-review` 保存的带范围评审。其 `status` 为 `pending`、`approved` 或 `changes-requested`。只有用户 Remote 能记录决定。`DispatchTeamRequest` 标识成员和幂等请求，描述任务并选择 `planning` 或 `execution`。执行还要求准确的已批准 `reviewRevision`。依赖关系和建议写入范围使用共享任务板。`TeamDispatchReceipt` 返回请求、成员、子 Session 和任务标识。未确认的检查点通过 `TeamWorkspaceMember.recoveryRequestId` 显示。用户核对任务和成员会话后，通过 `ReleaseTeamAssignment` 提供请求标识与当前工作区版本。解除会终止该请求，不重新投递或删除历史。

`RetireTeamWorkflowTask` 标识已显示的工作区版本、退回流程实例与尝试，以及旧任务和任务版本。`RetireTeamTaskRequest` 携带任务、版本和原所有者，供任务板原子检查所有者已停止。`TeamWorkspaceView.workflowAssignments` 包含派生的 `TeamWorkflowAssignment`，记录员工、Session、任务、可选父任务和原尝试；任务详情仍由 `agentTeam` 提供。作废写入既有删除墓碑，流程保持退回状态。[恢复参考](../../packages/team/team-workspace/README.zh.md)定义失败处理与显式恢复要求。

`TeamHistoryRequest.before` 与 `.after` 按来源 Session 保存排他事件偏移。`TeamHistoryPage` 返回从新到旧的 `entries`、续读位置 `before`、已观察的 `heads` 和 `hasMore`。每个 `TeamActivityEntry` 保留 `sourceSessionId`、`seq`、`time`、消息/任务/执行/审核/派发/组织类型、有限长度的文本，以及适用的发送方、接收方、阶段或执行状态。响应按配置的事件预算读取；Session 观察层负责日志准备。打开成员会话可查看流式文本、工具输出与交付物。

## 回放

`agentTeam` 投影按 `TeamId` 重放任务记录，并重放 Session 自身的模式选择。subagent 发现负责当前树成员关系，不将继承目录作为权限来源。Session 事件的 `seq` 和 `time` 负责排序和时间。已提交的持久化代次保持不变。[包 README](../../packages/team/agent-team/README.zh.md)定义任务操作和限制。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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

Types: [Agent](core.zh.md)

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

Types: [Agent](core.zh.md) · [AttachmentId](attachment.zh.md) · [EncodedImageAttachment](attachment.zh.md) · [ImageAttachmentRef](attachment.zh.md) · [SessionId](core.zh.md)

Source: [`packages/team/team-workspace/src/index.ts`](../../packages/team/team-workspace/src/index.ts)
<!-- END GENERATED cordis-surface -->
