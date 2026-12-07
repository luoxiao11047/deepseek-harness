/** Manually configured role teams, human requirements decisions, and continuable assignments. */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { TeamTaskId } from '@deepseek-ai/dsh-agent-team'
import { createUserMessage, HarnessError, resolveContextBudget } from '@deepseek-ai/dsh-llm'
import { markContextBudgetRequired, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-subagent'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { readHistory } from './history.ts'
import { DISPATCH_MARKER_PREFIX, validateDeliveryReview, workspaceProjection, type WorkspaceState } from './projection.ts'
import * as schema from './schemas.ts'
import { createMemberRuntime, MEMBER_SESSION_PREFIX } from './member-runtime.ts'
import type {
  ConfigureTeamRequest,
  DecideTeamReview,
  DispatchTeamRequest,
  RequestTeamReview,
  ReleaseTeamAssignment,
  TeamAssignment,
  TeamDispatchReceipt,
  TeamHistoryPage,
  TeamHistoryRequest,
  TeamReview,
  TeamWorkspaceView,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    teamWorkspace: TeamWorkspaceService
  }
}

/** Global roster defaults, continuable provider, and maximum raw events per history page. */
export interface Config {
  /** Continuable subagent provider used for manually configured members. */
  provider?: string
  /** Maximum raw participant events inspected by one history response. */
  historyWindow?: number
  /** Apply the profile's default roster to new standalone root Sessions. Default: false. */
  enabled?: Volatile<boolean>
  /** Default team member settings, validated by the workspace roster parser. Default: empty. */
  members?: Volatile<unknown[]>
}

function reject(message: string, code: string): never {
  throw new HarnessError(message, 'TEAM_WORKSPACE_' + code)
}

/**
 * Validate global member settings with the same parser as Session roster configuration.
 * @param config - factory or live Settings values for this profile.
 * @returns A detached roster snapshot, ready to record in a Session.
 */
function readDefaultRoster(config: Config): Pick<ConfigureTeamRequest, 'enabled' | 'members'> {
  const roster = schema.roster.safeParse({
    enabled: config.enabled?.get() ?? false,
    members: config.members?.get() ?? [],
  })
  if (!roster.success) {
    const detail = roster.error.issues[0]?.message ?? 'Invalid member configuration'
    reject(`Invalid global role team roster: ${detail}`, 'INVALID_DEFAULT_ROSTER')
  }
  const members = roster.data.members.filter(member => member.enabled !== false)
  if (roster.data.enabled && members.length === 0)
    reject('The global role team requires at least one member when enabled', 'INVALID_DEFAULT_ROSTER')
  return { ...roster.data, members }
}

/** Root-owned role team. Human configuration and decisions are routed by authenticated Agent Remotes. */
export class TeamWorkspaceService extends TypertRemoteService {
  static inject = [
    'agents',
    'agentTeams',
    'llm',
    'sessions',
    'sessionPersistence',
    'sessionQuery',
    'sessionProjections',
    'subagents',
    'storageDomain',
  ]
  static Config = z.object({
    provider: z.string().default('spawn'),
    historyWindow: z.number().step(1).min(1).default(128),
    enabled: z.boolean().default(false).volatile(),
    members: z.array(z.any<unknown>()).default([]).volatile(),
  })
  private projection!: ProjectionHandle<WorkspaceState>
  private readonly lifetime = new AbortController()
  private readonly tails = new Map<Agent, Promise<void>>()
  private readonly provider: string
  private readonly window: number
  private resources!: Awaited<ReturnType<typeof createMemberRuntime>>

  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'teamWorkspace')
    this.provider = config.provider ?? 'spawn'
    this.window = config.historyWindow ?? 128
    if (!this.provider.trim() || !Number.isSafeInteger(this.window) || this.window < 1)
      reject('Invalid workspace configuration', 'INVALID_CONFIG')
    readDefaultRoster(config)
  }

  protected async [Service.init](): Promise<void> {
    this.projection = await this.ctx.sessionProjections.register(workspaceProjection)
    this.resources = await createMemberRuntime(this.ctx, this.projection)
    const owner = this.ctx.fiber
    this.ctx.on('internal/config', (fiber, next) => {
      const candidate: unknown = next()
      if (fiber === owner) readDefaultRoster(candidate as Config)
      return candidate
    }, { prepend: true })
    this.ctx.on('agent/created', async ({ agent, source, signal }) => {
      const { header, firstLiveSeq } = agent.session
      if (!this.config.enabled?.get() || source !== 'startup') return
      if (header.isSeeded || firstLiveSeq !== 0 || header.origin !== undefined || header.parentSession !== undefined) return
      if (this.ctx.subagents.rootOf(agent) !== agent) return
      const roster = readDefaultRoster(this.config)
      await this.run(agent, signal, async (active) => {
        if (this.current(agent, undefined, false).view.revision === 0)
          await this.publishConfiguration(agent, roster, active)
      })
    })
    this.ctx.effect(() => async () => {
      this.lifetime.abort()
      await this.resources.dispose()
      await Promise.all(this.tails.values())
      const active = new Set<Agent>()
      for (const root of this.ctx.agents.list()) {
        if (root.session.header.origin === 'subagent') continue
        const state = this.projection.stateOf(root.session)
        if (!state.view.enabled) continue
        for (const member of state.view.members) {
          const child = member.sessionId && this.ctx.agents.get(member.sessionId)
          if (child) active.add(child)
        }
      }
      for (const child of active) child.cancel({ kind: 'disposed' }, { keepInbox: true })
      await Promise.all([...active].map(child => child.whenIdle()))
    })
  }

  /**
   * Enable shared Team mode and record the roster before callers can dispatch assignments.
   * @param agent - live root Session whose roster is being replaced.
   * @param input - validated roster snapshot.
   * @param active - cancellation checked before each selection is recorded.
   */
  private async publishConfiguration(
    agent: Agent,
    input: Pick<ConfigureTeamRequest, 'enabled' | 'members'>,
    active: AbortSignal,
  ): Promise<void> {
    await Promise.all(input.members.filter(member => member.model.contextBudget !== undefined)
      .map(member => this.validateModelSelection(member.model, active)))
    if (input.enabled && !this.ctx.agentTeams.isEnabled(agent))
      await this.ctx.agentTeams.setEnabled(agent, true, active)
    active.throwIfAborted()
    for (const member of input.members) {
      if (member.description !== undefined || member.enabled !== undefined || member.capabilities !== undefined)
        agent.session.append('workspace-team/capabilities', {
          memberId: member.id, capabilities: member.capabilities ?? { skills: [], mcp: [] },
        })
    }
    if (input.members.some(member => member.model.contextBudget !== undefined)) markContextBudgetRequired(agent.session)
    agent.session.append('workspace-team/configure', { enabled: input.enabled, members: input.members })
    await this.flush(agent)
  }

  /** Validate a member's exact route and local budget before publishing or starting it. */
  private async validateModelSelection(selection: ModelSelection, signal: AbortSignal): Promise<void> {
    const { contextBudget, ...route } = selection
    const config = await this.ctx.llm.resolveCallConfig(route, signal)
    if (contextBudget !== undefined) {
      const info = await this.ctx.llm.resolveModelInfo(route.provider, route.model)
      signal.throwIfAborted()
      resolveContextBudget(config, info, contextBudget)
    }
  }

  /** Scope user and coordinator commands to an exact live root. */
  private root(agent: Agent): Agent {
    if (this.ctx.subagents.rootOf(agent) !== agent || agent.session.header.origin === 'subagent')
      reject('This operation requires the root coordinator', 'ROOT_REQUIRED')
    return agent
  }

  /** Serialize admission and cross-service publication for each root, including disposal. */
  private async run<T>(
    agent: Agent,
    signal: AbortSignal | undefined,
    fn: (signal: AbortSignal) => T | Promise<T>,
  ): Promise<T> {
    this.root(agent)
    const active = signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal
    const result = (this.tails.get(agent) ?? Promise.resolve()).then(() => {
      active.throwIfAborted()
      this.root(agent)
      const failure = this.projection.stateOf(agent.session).view.failure
      if (failure) reject(failure, 'STATE_INVALID')
      return fn(active)
    })
    const tail = result.then(
      () => undefined,
      () => undefined,
    )
    this.tails.set(agent, tail)
    try {
      return await result
    } finally {
      if (this.tails.get(agent) === tail) this.tails.delete(agent)
    }
  }

  /** Confirm durability before any following operation may publish work. */
  private async flush(agent: Agent): Promise<void> {
    try {
      if (!(await this.ctx.sessions.flush(agent.session)))
        throw new Error('No durability listener participated')
    } catch (cause) {
      throw new HarnessError(
        'Workspace state changed in memory but persistence is unconfirmed; refresh the team before retrying',
        'TEAM_WORKSPACE_PERSISTENCE_UNCONFIRMED',
        { cause },
      )
    }
    const failure = this.projection.stateOf(agent.session).view.failure
    if (failure) reject(failure, 'STATE_INVALID')
  }

  /** Persist irreversible adoption before any staged review or assignment is published. */
  private async adoptDelivery(agent: Agent): Promise<void> {
    if (!this.projection.stateOf(agent.session).view.delivery) {
      agent.session.append('workspace-team/delivery-workflow', { version: 1 })
    }
    await this.flush(agent)
  }

  /** Check the caller's displayed revision and the current task-board selection. */
  private current(agent: Agent, expected?: number, requireEnabled = true): WorkspaceState {
    const state = this.projection.stateOf(agent.session)
    if (expected !== undefined && expected !== state.view.revision)
      reject('Workspace changed; reload the current revision', 'STALE_REVISION')
    if (requireEnabled && (!state.view.enabled || !this.ctx.agentTeams.isEnabled(agent)))
      reject('Enable the role team before assigning work', 'DISABLED')
    return state
  }

  /**
   * Read the roster and exact review for the caller's team.
   * @param agent - Live coordinator or member.
   * @returns Detached workspace projection.
   */
  getState(agent: Agent): TeamWorkspaceView {
    return structuredClone(this.projection.stateOf(this.ctx.subagents.rootOf(agent).session).view)
  }

  /**
   * Check whether the current member assignment permits execution against the current approved proposal.
   * @param agent - Exact live member requesting a domain tool.
   * @returns Whether this member has an authorized execution assignment.
   */
  canExecute(agent: Agent): boolean {
    return this.hasExecutionAssignment(agent, false)
  }

  /**
   * Select execution schemas before the loop commits the inputs claimed for its next request.
   * @param agent - Exact live member preparing a model step.
   * @returns Whether the member may advertise domain tools for its queued assignment.
   */
  canOfferExecutionTools(agent: Agent): boolean {
    return this.hasExecutionAssignment(agent, true)
  }

  /** The executor requires an entered message; schema capture may also see its inbox insertion. */
  private hasExecutionAssignment(agent: Agent, allowQueued: boolean): boolean {
    const root = this.ctx.subagents.rootOf(agent)
    const { view, assignments } = this.projection.stateOf(root.session)
    if (!view.enabled || !this.ctx.agentTeams.isEnabled(root)) return false
    const latest = assignments.findLast(
      item =>
        item.sessionId === agent.id &&
        (item.status === 'delivering' ||
          item.status === 'accepted' ||
          item.status === 'uncertain' ||
          item.status === 'released'),
    )
    const child = this.projection.stateOf(agent.session)
    const received = allowQueued ? (child.queued ?? child.received) : child.received
    if (
      view.failure ||
      (view.delivery
        ? !view.delivery.prototype || (view.review?.stage === 'acceptance' && view.review.status !== 'changes-requested')
        : view.review?.status !== 'approved') ||
      latest?.request.phase !== 'execution' ||
      latest.request.reviewRevision !== (view.delivery?.prototype?.revision ?? view.review?.revision) ||
      (view.delivery !== undefined && latest.deliveryRound !== view.delivery.round) ||
      !latest.taskId ||
      !latest.deliveryToken ||
      received?.senderId !== root.id ||
      received.marker !== DISPATCH_MARKER_PREFIX + latest.deliveryToken ||
      (latest.status !== 'accepted' && latest.status !== 'delivering')
    )
      return false
    const task = this.ctx.agentTeams.getTask(root, latest.taskId)
    if (task.revision === 1 && task.ready && !task.ownerId) return true
    return task.status === 'in_progress' && task.ownerId === agent.id
  }

  /**
   * Replace the unstarted roster and save the Team mode.
   * @param agent - User-authorized root Session.
   * @param request - Roster and expected workspace revision.
   * @param signal - Remote cancellation before publication.
   * @returns Updated workspace.
   */
  @Remote
  async configure(
    agent: Agent,
    request: ConfigureTeamRequest,
    signal?: AbortSignal,
  ): Promise<TeamWorkspaceView> {
    const parsed = schema.configureRequest.parse(request)
    const input = { ...parsed, members: parsed.members.filter(member => member.enabled !== false) }
    if (input.enabled && input.members.length === 0)
      reject('An enabled role team requires at least one enabled member', 'INVALID_ROSTER')
    return this.run(agent, signal, async (active) => {
      const { view } = this.current(agent, input.expectedRevision, false)
      for (const old of view.members) {
        const { sessionId: _sessionId, started, recoveryRequestId, ...config } = old
        if (
          (started || recoveryRequestId) &&
          !isDeepStrictEqual(
            input.members.find(row => row.id === old.id),
            config,
          )
        )
          reject(
            'Started members retain their configuration; use the member conversation to select a new model',
            'MEMBER_STARTED',
          )
      }
      const routes = new Map(
        input.members
          .filter(member => !view.members.some(old => isDeepStrictEqual(old.model, member.model)))
          .map(member => [JSON.stringify(member.model), member.model]),
      )
      const current = agent.model.current()
      const catalogs = new Map<string, Promise<Set<string>>>()
      await Promise.all(
        [...routes.values()].map(async (selection) => {
          if (selection.provider !== current?.provider || selection.model !== current.model) {
            let listed = catalogs.get(selection.provider)
            if (!listed) {
              listed = this.ctx.llm
                .listModels(selection.provider)
                .then(models => new Set(models.map(model => model.id)))
              catalogs.set(selection.provider, listed)
            }
            if (!(await listed).has(selection.model))
              reject(`Model ${selection.provider}/${selection.model} is unavailable`, 'MODEL_UNAVAILABLE')
          }
          if (selection.contextBudget === undefined) await this.validateModelSelection(selection, active)
        }),
      )
      await this.publishConfiguration(agent, input, active)
      return this.getState(agent)
    })
  }

  /**
   * Submit a new proposal for user confirmation.
   * @param agent - Live root coordinator.
   * @param request - New content and expected revision.
   * @param signal - Cancellation before publication.
   * @returns Workspace containing the pending proposal.
   */
  async requestReview(
    agent: Agent,
    request: RequestTeamReview,
    signal?: AbortSignal,
  ): Promise<TeamWorkspaceView> {
    const input = schema.reviewRequest.parse(request)
    return this.run(agent, signal, async (active) => {
      const { view, assignments } = this.current(agent, input.expectedRevision)
      const { expectedRevision: _expected, ...payload } = input
      const review: TeamReview = schema.review.parse({
        ...payload,
        revision: (view.review?.revision ?? 0) + 1,
        status: 'pending',
      })
      validateDeliveryReview(view, review, assignments)
      if (review.stage) await this.adoptDelivery(agent)
      if (review.stage === 'acceptance') await this.validateAcceptance(agent, review, active)
      if (review.stage === 'acceptance') this.checkAcceptanceTasks(agent, review)
      agent.session.append('workspace-team/review', review)
      await this.flush(agent)
      return this.getState(agent)
    })
  }

  /**
   * Record a human decision and notify the coordinator.
   * @param agent - User-authorized root Session.
   * @param request - Displayed revision, decision and optional feedback.
   * @param signal - Cancellation before publication.
   * @returns Workspace after the decision.
   */
  @Remote
  async decideReview(
    agent: Agent,
    request: DecideTeamReview,
    signal?: AbortSignal,
  ): Promise<TeamWorkspaceView> {
    const input = schema.decisionRequest.parse(request)
    return this.run(agent, signal, async (active) => {
      const { view } = this.current(agent, input.expectedRevision)
      if (!view.review || view.review.revision !== input.reviewRevision || view.review.status !== 'pending')
        reject('The displayed requirements are no longer pending', 'STALE_REVIEW')
      if (view.delivery && !view.review.stage)
        reject('This legacy proposal cannot be decided after staged delivery adoption; submit an architecture proposal', 'STAGE_REQUIRED')
      const review = {
        ...view.review,
        status: input.decision === 'approve' ? ('approved' as const) : ('changes-requested' as const),
        ...(input.feedback ? { feedback: input.feedback } : {}),
      }
      schema.review.parse(review)
      if (review.stage === 'acceptance' && review.status === 'approved') {
        await this.validateAcceptance(agent, review, active)
        this.checkAcceptanceTasks(agent, review)
      }
      agent.session.append('workspace-team/review', review)
      await this.flush(agent)
      agent.followup(
        createUserMessage({
          source: { kind: 'user' },
          content: [
            {
              type: 'text',
              text: `Team ${review.stage ?? 'requirements'} review #${review.revision}: ${review.status === 'approved'
                ? 'approved' : 'changes requested'}.${review.baseRevision === undefined ? '' : ` Based on approved revision #${review.baseRevision}.`}${
                review.deliveryRound === undefined ? '' : ` Delivery round ${review.deliveryRound}.`}${
                review.feedback ? `\nFeedback: ${review.feedback}` : ''}`,
            },
          ],
        }),
      )
      return this.getState(agent)
    })
  }

  /**
   * Retire an ambiguous request after the user checks the task board and member conversation.
   * @param agent - User-authorized coordinator Session.
   * @param request - Displayed workspace revision and request identity.
   * @param signal - Cancellation before saving the acknowledgement.
   * @returns Workspace ready to accept a new request identity for this member.
   */
  @Remote
  async releaseAssignment(
    agent: Agent,
    request: ReleaseTeamAssignment,
    signal?: AbortSignal,
  ): Promise<TeamWorkspaceView> {
    const input = schema.releaseRequest.parse(request)
    return this.run(agent, signal, async () => {
      const { assignments, view } = this.current(agent, input.expectedRevision, false)
      const assignment = assignments.find(row => row.request.requestId === input.requestId)
      if (!assignment || !view.members.some(member => member.recoveryRequestId === input.requestId))
        reject('This assignment has no unresolved checkpoint', 'RECOVERY_UNAVAILABLE')
      await this.save(agent, { ...assignment, status: 'released' })
      return this.getState(agent)
    })
  }

  /**
   * Interrupt the coordinator and its manually configured members without deleting their assignments.
   * @param agent - User-authorized root coordinator.
   * @param signal - Cancellation before issuing the interrupt.
   */
  @Remote
  async stop(agent: Agent, signal?: AbortSignal): Promise<void> {
    this.root(agent)
    signal?.throwIfAborted()
    agent.cancel({ kind: 'user' }, { keepInbox: true })
    await this.run(agent, signal, () => {
      for (const member of this.getState(agent).members) {
        if (member.sessionId) this.ctx.subagents.interrupt(member.sessionId, { kind: 'ancestor', agent })
      }
    })
  }

  /**
   * Read bounded real event windows from the coordinator and its configured children.
   * @param agent - User-authorized root Session.
   * @param request - Exclusive per-source page offsets.
   * @param signal - Cancellation during source observation.
   * @returns Newest-first activity with stable source identity.
   */
  @Remote
  async history(agent: Agent, request: TeamHistoryRequest, signal?: AbortSignal): Promise<TeamHistoryPage> {
    this.root(agent)
    const input = schema.historyRequest.parse(request)
    const active = signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal
    const roster = new Set(this.getState(agent).members.map(member => member.sessionId))
    const children = await this.ctx.subagents.listDescendants(agent.id, active)
    const ids = children.filter(child => roster.has(child.id)).map(child => child.id)
    return readHistory(this.ctx, [agent.id, ...ids], input, this.window, active)
  }

  /** Save a dispatch checkpoint before the next independently fallible operation. */
  private async save(agent: Agent, assignment: TeamAssignment): Promise<void> {
    agent.session.append('workspace-team/assignment', assignment)
    await this.flush(agent)
  }

  /** Reconcile task ownership after confirmed delivery, including a retry following a failed board write. */
  private async assignOwner(agent: Agent, receipt: TeamDispatchReceipt): Promise<void> {
    const task = this.ctx.agentTeams.getTask(agent, receipt.taskId)
    if (task.status === 'pending' && task.revision === 1) {
      await this.ctx.agentTeams.updateTask(agent, {
        taskId: task.id,
        expectedRevision: task.revision,
        action: 'reassign',
        owner: receipt.sessionId,
      })
    }
  }

  /** Confirm that every current delivery task settled and each report cites its reviewer's completed assignment. */
  private async validateAcceptance(agent: Agent, review: TeamReview, signal: AbortSignal): Promise<void> {
    const { view, assignments } = this.current(agent)
    const children = await this.ctx.subagents.listDescendants(agent.id, signal)
    const members = new Set(view.members.map(member => member.sessionId))
    if (children.some(child => members.has(child.id) && (child.kind === 'diagnostic' || child.activity === 'running')) ||
      view.members.some(member => member.sessionId && this.ctx.agents.get(member.sessionId)))
      reject('Wait for team members to settle and restore unavailable conversations before final acceptance', 'ACCEPTANCE_INCOMPLETE')
    const bySession = new Map<SessionId, (TeamAssignment & { taskId: TeamTaskId; deliveryToken: string })[]>()
    for (const assignment of assignments) {
      if (assignment.status !== 'accepted' || assignment.request.workKind !== 'acceptance' ||
        assignment.request.reviewRevision !== review.baseRevision || assignment.deliveryRound !== review.deliveryRound) continue
      if (!assignment.deliveryToken || !assignment.taskId)
        reject('Acceptance task delivery is missing its task or token', 'STATE_INVALID')
      const rows = bySession.get(assignment.sessionId) ?? []
      rows.push({ ...assignment, taskId: assignment.taskId, deliveryToken: assignment.deliveryToken })
      bySession.set(assignment.sessionId, rows)
    }
    await Promise.all([...bySession].map(async ([sessionId, rows]) => {
      using observed = await this.ctx.sessionQuery.observeSession(sessionId, { signal, projectionMode: 'none' })
      const tokens = new Map(rows.map(row => [DISPATCH_MARKER_PREFIX + row.deliveryToken, row]))
      const verdicts = new Map(rows.map(row => [row.taskId, { failed: false, authored: false }]))
      let current: (typeof rows)[number] | undefined
      for (const event of observed.events) {
        if (event.seq < observed.inheritedEventCount) continue
        if (event.type === 'user/message' && event.data.source.kind === 'agent-message' &&
          event.data.source.senderSessionId === agent.id) {
          const marker = event.data.content.find(block => block.type === 'text' && block.text.startsWith(DISPATCH_MARKER_PREFIX))
          if (marker?.type === 'text') current = tokens.get(marker.text)
        }
        if (!current || event.type !== 'assistant/message') continue
        const verdict = verdicts.get(current.taskId)
        if (!verdict) reject('Acceptance task verdict state is missing', 'STATE_INVALID')
        verdict.authored = false
        const text = event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
        let value: unknown
        try {
          value = JSON.parse(text)
        } catch (_ordinaryAssistantText) {
          // Ordinary member discussion is not a structured acceptance report.
          continue
        }
        const result = schema.authoredAcceptanceResult.safeParse(value)
        if (result.success && result.data.taskId === current.taskId) {
          if (result.data.result === 'failed') verdict.failed = true
          const report = review.reports?.find(row => row.taskId === current?.taskId)
          if (report) {
            const { memberId: _identity, ...expected } = report
            verdict.authored = !verdict.failed && isDeepStrictEqual(result.data, expected)
          }
        }
      }
      for (const row of rows) {
        const verdict = verdicts.get(row.taskId)
        if (!verdict) reject('Acceptance task verdict state is missing', 'STATE_INVALID')
        if (verdict.failed)
          reject(`Acceptance task ${row.taskId} reported a failure; repair the implementation and obtain fresh acceptance in a new round`, 'ACCEPTANCE_INCOMPLETE')
        if (review.reports?.some(report => report.taskId === row.taskId) && !verdict.authored)
          reject(`Acceptance report ${row.taskId} from ${row.request.memberId} must quote that member's final JSON verdict and evidence for this task`, 'ACCEPTANCE_INCOMPLETE')
      }
    }))
    this.checkAcceptanceTasks(agent, review)
  }

  /** Recheck mutable board and live-member facts after asynchronous prerequisites, immediately before appending a review. */
  private checkAcceptanceTasks(agent: Agent, review: TeamReview): void {
    const { view, assignments, repairRequired } = this.current(agent)
    if (review.baseRevision !== view.delivery?.prototype?.revision || review.deliveryRound !== view.delivery?.round ||
      view.members.some(member => member.sessionId && this.ctx.agents.get(member.sessionId)))
      reject('The delivery round, approved prototype or active members changed; refresh final acceptance', 'ACCEPTANCE_INCOMPLETE')
    const related = assignments.filter(row => row.request.phase === 'execution' &&
      row.request.reviewRevision === view.delivery?.prototype?.revision)
    if (repairRequired && !related.some(row => row.request.workKind === 'development' &&
      row.deliveryRound === view.delivery?.round && row.status === 'accepted' && row.taskId !== undefined &&
      this.ctx.agentTeams.getTask(agent, row.taskId).status === 'completed'))
      reject('A returned delivery requires completed repair work before renewed acceptance', 'ACCEPTANCE_INCOMPLETE')
    for (const row of related) {
      if (row.status === 'released' && (!row.taskId ||
        ['completed', 'deleted'].includes(this.ctx.agentTeams.getTask(agent, row.taskId).status))) continue
      if (row.status !== 'accepted' || !row.taskId ||
        this.ctx.agentTeams.getTask(agent, row.taskId).status !== 'completed')
        reject('Complete all delivery tasks and resolve unconfirmed assignments before final acceptance', 'ACCEPTANCE_INCOMPLETE')
    }
    for (const report of review.reports ?? []) {
      const row = related.find(candidate => candidate.taskId === report.taskId &&
        candidate.request.memberId === report.memberId && candidate.request.workKind === 'acceptance' &&
        candidate.deliveryRound === view.delivery?.round)
      if (!row || !row.taskId || this.ctx.agentTeams.getTask(agent, row.taskId).ownerId !== row.sessionId)
        reject('Each passing report must cite its reviewer\'s completed acceptance task in this delivery round', 'ACCEPTANCE_INCOMPLETE')
    }
  }

  /**
   * Deliver a planning or approved execution assignment exactly once per request identity.
   * @param agent - Exact live coordinator.
   * @param request - Member assignment, idempotency identity and applicable approved revision.
   * @param signal - Cancellation before cross-Session delivery.
   * @returns Accepted assignment and child Session identities.
   */
  async dispatch(
    agent: Agent,
    request: DispatchTeamRequest,
    signal?: AbortSignal,
  ): Promise<TeamDispatchReceipt> {
    const input = schema.dispatchRequest.parse(request)
    return this.run(agent, signal, async (active) => {
      const { view, assignments, safeReservations } = this.current(agent)
      const member = view.members.find(row => row.id === input.memberId)
      if (!member) reject('Unknown roster member', 'MEMBER_NOT_FOUND')
      const prior = assignments.find(row => row.request.requestId === input.requestId)
      if (prior && !isDeepStrictEqual(prior.request, input))
        reject('Assignment request identity already used with different content', 'REQUEST_CONFLICT')
      if (prior?.status === 'released')
        reject('This request has been retired by the user; choose a new request identity', 'REQUEST_RETIRED')
      if (prior?.status === 'accepted' && prior.taskId) {
        await this.flush(agent)
        const receipt = {
          requestId: input.requestId,
          memberId: member.id,
          sessionId: prior.sessionId,
          taskId: prior.taskId,
        }
        if (!view.delivery || prior.request.planningStage ||
          (prior.request.reviewRevision === view.delivery.prototype?.revision &&
            prior.deliveryRound === view.delivery.round &&
            !(view.review?.stage === 'acceptance' && view.review.status !== 'changes-requested')))
          await this.assignOwner(agent, receipt)
        return receipt
      }
      const staged = view.delivery !== undefined || input.planningStage !== undefined || input.workKind !== undefined
      if (staged) {
        if (input.phase === 'planning') {
          if (!input.planningStage || input.workKind !== undefined)
            reject('Planning requires an explicit architecture or prototype stage', 'STAGE_REQUIRED')
          if (input.planningStage === 'prototype' && (!view.delivery?.architecture ||
            input.reviewRevision !== view.delivery.architecture.revision))
            reject('Prototype planning requires the approved architecture revision', 'APPROVAL_REQUIRED')
        } else {
          if (!input.workKind || input.planningStage !== undefined)
            reject('Execution requires an explicit development or acceptance work kind', 'STAGE_REQUIRED')
          if (view.review?.stage === 'acceptance' && view.review.status !== 'changes-requested')
            reject('Final acceptance freezes execution until a new architecture or prototype proposal', 'DELIVERY_FROZEN')
          if (!view.delivery?.prototype || input.reviewRevision !== view.delivery.prototype.revision)
            reject('Execution requires the current approved prototype revision', 'APPROVAL_REQUIRED')
          if (prior && prior.deliveryRound !== view.delivery.round)
            reject('This waiting assignment belongs to an earlier delivery round; use a new request identity', 'ACCEPTANCE_INCOMPLETE')
        }
      } else if (
        input.phase === 'execution' &&
        (view.review?.status !== 'approved' || view.review.revision !== input.reviewRevision)
      )
        reject('Execution requires the current approved requirements revision', 'APPROVAL_REQUIRED')
      if (
        assignments.some(
          row =>
            row.request.memberId === member.id &&
            !(row === prior && row.status === 'reserved' && safeReservations.includes(input.requestId)) &&
            (row.status === 'uncertain' || row.status === 'delivering' || row.status === 'reserved'),
        )
      )
        reject(
          'A previous assignment has an unconfirmed outcome; inspect its task and member conversation',
          'DELIVERY_UNCONFIRMED',
        )
      const children = await this.ctx.subagents.listDescendants(agent.id, active)
      const child = children.find(candidate => candidate.id === member.sessionId)
      if (child?.kind === 'diagnostic')
        reject('Member Session is unavailable: ' + child.reason, 'MEMBER_UNAVAILABLE')
      const existing = child !== undefined
      if (!existing) {
        const provider = this.ctx.subagents.getProvider(this.provider)
        if (!provider?.prepareContinuable || !provider.capabilities.agentOptions)
          reject(
            'Team provider must support continuable children with model selection',
            'PROVIDER_UNAVAILABLE',
          )
        await this.validateModelSelection(member.model, active)
      }
      const sessionId = member.sessionId ?? prior?.sessionId ?? SessionId(MEMBER_SESSION_PREFIX + randomUUID())
      if (staged) await this.adoptDelivery(agent)
      const currentRound = this.projection.stateOf(agent.session).view.delivery?.round
      const repairs = !prior && input.workKind === 'development' && assignments.some(row =>
        row.request.workKind === 'acceptance' && row.request.reviewRevision === input.reviewRevision &&
        row.deliveryRound === currentRound)
      if (staged && currentRound === undefined) reject('Staged delivery adoption is missing', 'STATE_INVALID')
      const deliveryRound = input.phase === 'execution' && currentRound !== undefined
        ? prior?.deliveryRound ?? currentRound + (repairs ? 1 : 0) : undefined
      const round = deliveryRound === undefined ? {} : { deliveryRound }
      let taskId = prior?.taskId
      if (!taskId) {
        active.throwIfAborted()
        if (prior?.status !== 'reserved')
          await this.save(agent, { request: input, sessionId, ...round, status: 'reserved' })
        try {
          taskId = (await this.ctx.agentTeams.createTask(agent, input, active)).id
        } catch (cause) {
          // The board identifies the only failure that may follow its append.
          if (!(cause instanceof HarnessError && cause.code === 'TEAM_TASK_PERSISTENCE_UNCONFIRMED')) {
            await this.save(agent, { request: input, sessionId, ...round, status: 'ready', error: String(cause) })
          }
          throw cause
        }
        await this.save(agent, { request: input, sessionId, taskId, ...round, status: 'ready' })
      }
      const task = this.ctx.agentTeams.getTask(agent, taskId)
      if (!task.ready || task.status !== 'pending')
        reject(
          `Task ${taskId} is waiting for its dependencies. Retry request ${input.requestId} when ready.`,
          'TASK_BLOCKED',
        )
      if (this.ctx.agents.get(sessionId))
        reject(
          `Member is busy. Retry request ${input.requestId} after its current activation settles.`,
          'MEMBER_BUSY',
        )
      active.throwIfAborted()
      const record = { request: input, sessionId, taskId, ...round, deliveryToken: randomUUID() }
      const prompt = [
        { type: 'text' as const, text: DISPATCH_MARKER_PREFIX + record.deliveryToken },
        {
          type: 'text' as const,
          text: JSON.stringify({
            member: member.name,
            role: member.role,
            instructions: member.instructions,
            taskId,
            phase: input.phase,
            planningStage: input.planningStage,
            workKind: input.workKind,
            deliveryRound,
            subject: input.subject,
            description: input.description,
            requirements: staged
              ? input.phase === 'execution' ? view.delivery?.prototype
                : input.planningStage === 'prototype' ? view.delivery?.architecture : undefined
              : view.review,
            writeScopes: input.writeScopes,
          }),
        },
      ]
      await this.save(agent, { ...record, status: 'delivering' })
      try {
        await this.resources.admit(sessionId, member)
        if (existing) await this.ctx.subagents.sendMessage(agent, sessionId, prompt, { signal: active })
        else
          await this.ctx.subagents.startActivation({
            provider: this.provider,
            childId: sessionId,
            parent: agent,
            label: member.name,
            prompt,
            agentOptions: { ...member.model, reasoningEffort: member.model.reasoningEffort,
              contextBudget: member.model.contextBudget, maxTokens: undefined },
            signal: active,
            delivery: 'parent',
          })
      } catch (cause) {
        if (cause instanceof HarnessError && cause.code === 'ACTIVATION_LIMIT_REACHED') {
          await this.save(agent, { ...record, status: 'ready' })
          throw cause
        }
        await this.save(agent, { ...record, status: 'uncertain', error: String(cause) })
        throw new HarnessError(
          'Delivery was not confirmed; inspect the member conversation before assigning more work',
          'TEAM_WORKSPACE_DELIVERY_UNCONFIRMED',
          { cause },
        )
      }
      await this.save(agent, { ...record, status: 'accepted' })
      const receipt = { memberId: member.id, sessionId, taskId, requestId: input.requestId }
      await this.assignOwner(agent, receipt)
      return receipt
    })
  }
}

export default TeamWorkspaceService
