/** Manually configured role teams, human requirements decisions, and continuable assignments. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { ZodError } from 'zod'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import { TeamError, type TeamTaskId } from '@deepseek-ai/dsh-agent-team'
import type { AttachmentId, EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { createUserMessage, HarnessError, resolveContextBudget } from '@deepseek-ai/dsh-llm'
import { markContextBudgetRequired, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-subagent'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { createAvatarAccess, type AvatarAccess } from './avatars.ts'
import { parseWorkflow, routeWorkflow, workflowXml } from './workflow.ts'
import type { ProposeTeamWorkflow, StartTeamWorkflow, DecideTeamWorkflowNode, AdvanceTeamWorkflow, TeamWorkflowInstance, TeamWorkflowInstanceId, TeamWorkflowTemplate, TeamWorkflowPreparation } from './types.ts'
import { readHistory } from './history.ts'
import { DISPATCH_MARKER_PREFIX, projectWorkspaceView, validateDeliveryReview, workspaceProjection, type WorkspaceState } from './projection.ts'
import * as schema from './schemas.ts'
import { createMemberRuntime, MEMBER_SESSION_PREFIX } from './member-runtime.ts'
import { normalizeTeamProfileDefaults, resolveTeamProfile } from './profile-composition.ts'
import type {
  ConfigureTeamRequest,
  DecideTeamReview,
  DispatchTeamRequest,
  RequestTeamReview,
  ReleaseTeamAssignment,
  RetireTeamWorkflowTask,
  TeamAssignment,
  TeamDispatchReceipt,
  TeamHistoryPage,
  TeamHistoryRequest,
  TeamProfileSettings,
  TeamCompanyProfileSettings,
  TeamReview,
  TeamReviewView,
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
  /** Manager identity and private instructions for new root Sessions. */
  manager?: Volatile<unknown>
  /** Saved process templates available to new root Sessions. */
  templates?: Volatile<unknown[]>
  /** Default department directory and responsibilities. */
  departments?: Volatile<unknown[]>
  /** Common company instructions and knowledge guidance adopted by new work. */
  company?: Volatile<unknown>
  /** Department-specific guidance, resources and exact workflow references for new work. */
  departmentProfiles?: Volatile<unknown[]>
}

function reject(message: string, code: string): never {
  throw new HarnessError(message, 'TEAM_WORKSPACE_' + code)
}

/**
 * Validate author settings without resolving inherited employee resources.
 * @param config - factory or live Settings values for this profile.
 * @returns Detached profile inputs, including disabled members for settings and avatar reads.
 */
function readProfileRoster(config: Config): TeamCompanyProfileSettings {
  const departments = config.departments?.get()
  const manager = config.manager?.get()
  const templates = config.templates?.get()
  const company = config.company?.get()
  const departmentProfiles = config.departmentProfiles?.get()
  const roster = schema.companyProfileSettings.safeParse({
    ...(manager && Object.keys(manager).length > 0 ? { manager } : {}),
    ...(templates?.length && { templates }),
    enabled: config.enabled?.get() ?? false,
    members: config.members?.get() ?? [],
    ...(departments?.length && { departments }),
    ...(company === undefined ? {} : { company }),
    ...(departmentProfiles?.length && { departmentProfiles }),
  })
  if (!roster.success) {
    const detail = roster.error.issues[0]?.message ?? 'Invalid member configuration'
    reject(`Invalid global role team roster: ${detail}`, 'INVALID_DEFAULT_ROSTER')
  }
  if (roster.data.enabled && !roster.data.members.some(member => member.enabled !== false))
    reject('The global role team requires at least one member when enabled', 'INVALID_DEFAULT_ROSTER')
  return normalizeTeamProfileDefaults(roster.data)
}

/** Resolve and validate the effective roster before profile adoption or configuration publication. */
function resolveProfileRoster(config: Config): TeamProfileSettings {
  try {
    return resolveTeamProfile(readProfileRoster(config))
  } catch (error) {
    if (!(error instanceof ZodError)) throw error
    const issue = error.issues[0]
    const detail = issue === undefined ? 'Invalid composed configuration' : `${issue.path.join('.')}: ${issue.message}`
    reject(`Invalid global role team roster: ${detail}`, 'INVALID_DEFAULT_ROSTER')
  }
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
    manager: z.any<unknown>().default({}).volatile(),
    templates: z.array(z.any<unknown>()).default([]).volatile(),
    departments: z.array(z.any<unknown>()).default([]).volatile(),
    company: z.any<unknown>().default({}).volatile(),
    departmentProfiles: z.array(z.any<unknown>()).default([]).volatile(),
  })
  private projection!: ProjectionHandle<WorkspaceState>
  private readonly lifetime = new AbortController()
  private readonly tails = new Map<Agent, Promise<void>>()
  private readonly provider: string
  private readonly window: number
  private resources!: Awaited<ReturnType<typeof createMemberRuntime>>
  private readonly admittedTemplates = new Map<string,string[]>()
  private avatars!: AvatarAccess

  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'teamWorkspace')
    this.provider = config.provider ?? 'spawn'
    this.window = config.historyWindow ?? 128
    if (!this.provider.trim() || !Number.isSafeInteger(this.window) || this.window < 1)
      reject('Invalid workspace configuration', 'INVALID_CONFIG')
    resolveProfileRoster(config)
  }

  protected async [Service.init](): Promise<void> {
    this.avatars = await createAvatarAccess(this.ctx)
    const defaults = readProfileRoster(this.config)
    await Promise.all((defaults.templates ?? []).map(template => this.validateWorkflowTemplate(template)))
    this.avatars.validate(defaults)
    this.projection = await this.ctx.sessionProjections.register(workspaceProjection)
    this.resources = await createMemberRuntime(this.ctx, this.projection)
    const owner = this.ctx.fiber
    this.ctx.on('internal/config', (fiber, next) => {
      const candidate: unknown = next()
      if (fiber === owner) {
        const profile = resolveProfileRoster(candidate as Config)
        const saved = readProfileRoster(this.config).templates ?? []
        for (const template of profile.templates ?? []) {
          const departments = this.admittedTemplates.get(createHash('sha256').update(template.xml).digest('hex'))
          if (!departments)
            reject('Validate the BPMN version before saving company settings', 'INVALID_WORKFLOW')
          if (departments.some(id => !profile.departments?.some(row => row.id === id)))
            reject('Workflow references an unknown department', 'INVALID_WORKFLOW')
          const prior = saved.find(row => row.id === template.id)
          if (prior && (prior.version > template.version || prior.version === template.version && !isDeepStrictEqual(prior, template)))
            reject('A changed template needs a new version', 'STALE_REVISION')
        }
        this.avatars.validate(profile)
      }
      return candidate
    }, { prepend: true })
    this.ctx.on('agent/created', async ({ agent, source, signal }) => {
      const { header, firstLiveSeq } = agent.session
      const restored = this.projection.stateOf(agent.session).view.workflow
      if (restored && !isDeepStrictEqual(restored.graph, await parseWorkflow(restored.template.xml)))
        reject('Recorded workflow activities disagree with the accepted BPMN version','STATE_INVALID')
      if (source === 'resume') {
        await this.reconcileWorkflow(agent, signal)
        return
      }
      if (!this.config.enabled?.get() || source !== 'startup') return
      if (header.isSeeded || firstLiveSeq !== 0 || header.origin !== undefined || header.parentSession !== undefined) return
      if (this.ctx.subagents.rootOf(agent) !== agent) return
      const profile = resolveProfileRoster(this.config)
      const roster = { ...profile, members: profile.members.filter(member => member.enabled !== false) }
      await this.run(agent, signal, async (active) => {
        if (this.current(agent, undefined, false).view.revision === 0)
          await this.publishConfiguration(agent, roster, active)
      })
    })
    this.ctx.on('agent/turn-stopping', ({ agent, signal }) => this.reconcileWorkflow(agent, signal), { global: true })
    const runs = new Map<SessionId, { runId: string; entered?: { senderId: string; marker: string } }>()
    this.ctx.on('subagent/start', (info) => {
      const root = this.ctx.agents.get(info.parentSessionId)
      if (root && this.projection.stateOf(root.session).view.members.some(member => member.sessionId === info.id))
        runs.set(info.id, { runId: info.runId })
    }, { global: true })
    this.ctx.on('session/event', (session, event) => {
      const run = runs.get(session.id)
      if (!run) return
      if (event.type === 'turn/start') delete run.entered
      if (event.type === 'turn/end') {
        const entered = this.projection.stateOf(session).received
        if (entered) run.entered = entered
      }
    }, { global: true })
    this.ctx.on('subagent/end', (info) => {
      const run = runs.get(info.id)
      if (run?.runId !== info.runId) return
      runs.delete(info.id)
      if (this.lifetime.signal.aborted || run.entered?.senderId !== info.parentSessionId) return
      const root = this.ctx.agents.get(info.parentSessionId)
      if (!root || this.ctx.subagents.rootOf(root) !== root) return
      void this.run(root, undefined, async (active) => {
        const state = this.current(root, undefined, false)
        const assignment = state.assignments.find(row => row.sessionId === info.id && row.deliveryToken &&
          DISPATCH_MARKER_PREFIX + row.deliveryToken === run.entered?.marker)
        const link = assignment?.request.workflow
        const workflow = state.view.workflow
        if (!assignment || !link || !workflow || workflow.status !== 'running' || workflow.id !== link.instanceId) return
        const node = workflow.nodes.find(row => row.nodeId === link.nodeId)
        if (node?.status !== 'ready' || (node.assignmentAttempt ?? workflow.attempt) !== link.attempt) return
        if (info.stopReason === 'completed') {
          if (state.view.enabled && this.ctx.agentTeams.isEnabled(root))
            await this.collectWorkflowEvidence(root, state, workflow, active, { settledNodeId: node.nodeId })
          return
        }
        const instance = structuredClone(workflow)
        this.returnWorkflow(instance, this.downstreamNodes(instance, link.nodeId), state.assignments)
        const failed = instance.nodes.find(node => node.nodeId === link.nodeId)
        if (failed) failed.evidence = `Task ${assignment.taskId ?? assignment.request.requestId} ended: ${info.stopReason}`
        await this.recordProcess(root, instance)
      }).catch((cause: unknown) => {
        if (!this.lifetime.signal.aborted) this.ctx.logger.error(new HarnessError(
          `Workflow settlement for member ${info.id} could not be confirmed`, 'TEAM_WORKSPACE_PERSISTENCE_UNCONFIRMED', { cause }))
      })
    },{ global:true })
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

  /** Reconcile durable task evidence at a live root lifecycle event. */
  private async reconcileWorkflow(agent: Agent, signal?: AbortSignal): Promise<void> {
    if (agent.session.header.origin === 'subagent' || this.ctx.subagents.rootOf(agent) !== agent) return
    const { view } = this.projection.stateOf(agent.session)
    if (!view.enabled || view.failure || view.workflow?.status !== 'running') return
    await this.run(agent, signal, async (active) => {
      const state = this.current(agent, undefined, false)
      if (state.view.enabled && state.view.workflow?.status === 'running' && this.ctx.agentTeams.isEnabled(agent))
        await this.collectWorkflowEvidence(agent, state, state.view.workflow, active)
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
    input: TeamProfileSettings,
    active: AbortSignal,
  ): Promise<void> {
    await Promise.all((input.templates ?? []).map(async (template) => {
      const graph = await parseWorkflow(template.xml)
      if (graph.nodes.some(node => node.departmentId && !input.departments?.some(department => department.id === node.departmentId)))
        reject('Workflow references an unknown department','INVALID_WORKFLOW')
    }))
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
    const { enabled, members, departments } = input
    if (input.manager || input.templates || members.some(member => member.avatar) ||
      departments?.some(row => row.leaderMemberId) || this.projection.stateOf(agent.session).managed)
      agent.session.append('workspace-team/management', { enabled, members, ...(departments && { departments }),
        ...(input.manager && { manager:input.manager }), ...(input.templates && { templates:input.templates }) })
    else if (departments === undefined) agent.session.append('workspace-team/configure', { enabled, members })
    else agent.session.append('workspace-team/organization', { enabled, members, departments })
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
  private async flush(agent: Agent, failureMessage = 'Workspace state changed in memory but persistence is unconfirmed; refresh the team before retrying'): Promise<void> {
    try {
      if (!(await this.ctx.sessions.flush(agent.session)))
        throw new Error('No durability listener participated')
    } catch (cause) {
      throw new HarnessError(
        failureMessage,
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
    return structuredClone(projectWorkspaceView(this.projection.stateOf(this.ctx.subagents.rootOf(agent).session)))
  }

  /**
   * Resolve the caller's live departmental delegation role.
   * @param agent - exact caller.
   * @returns Whether this member currently heads its department.
   */
  isDepartmentHead(agent: Agent): boolean {
    const root = this.ctx.subagents.rootOf(agent)
    const { view } = this.projection.stateOf(root.session)
    const member = view.members.find(row => row.sessionId === agent.id)
    return view.enabled && !view.failure && !!member && !!member.departmentId &&
      !!view.departments?.some(row => row.id === member.departmentId && row.leaderMemberId === member.id)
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
      (view.workflow && latest?.request.phase === 'execution' && !latest.request.workflow) ||
      (latest?.request.workflow && !this.workflowAllows(view, latest.request)) ||
      (view.delivery
        ? !view.delivery.prototype || (view.review?.stage === 'acceptance' && view.review.status !== 'changes-requested')
        : (!latest?.request.workflow || !!view.review) && view.review?.status !== 'approved') ||
      latest?.request.phase !== 'execution' ||
      latest.request.reviewRevision !== (view.delivery?.prototype?.revision ?? view.review?.revision ?? view.workflow?.reviewRevision) ||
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
    const { expectedRevision, ...authoring } = schema.configureRequest.parse(request)
    const resolved = resolveTeamProfile(authoring)
    const input = { ...resolved, expectedRevision, members: resolved.members.filter(member => member.enabled !== false) }
    if (input.enabled && input.members.length === 0)
      reject('An enabled role team requires at least one enabled member', 'INVALID_ROSTER')
    return this.run(agent, signal, async (active) => {
      const { view } = this.current(agent, input.expectedRevision, false)
      this.avatars.validate(resolved, view)
      if (view.departments !== undefined && input.departments === undefined)
        reject('The established organization requires a complete department list', 'INVALID_ROSTER')
      const departments = new Map(view.departments?.map(department => [department.id, department]))
      const updatedDepartments = new Map(input.departments?.map(department => [department.id, department]))
      for (const old of view.members) {
        const { sessionId: _sessionId, started, recoveryRequestId, ...config } = old
        if (!started && !recoveryRequestId) continue
        const replacement = input.members.find(row => row.id === old.id)
        if (!replacement || !isDeepStrictEqual({ ...replacement, avatar: undefined }, { ...config, avatar: undefined }))
          reject(
            'Started members retain their configuration; use the member conversation to select a new model',
            'MEMBER_STARTED',
          )
        if (old.departmentId !== undefined && !isDeepStrictEqual(
          { ...departments.get(old.departmentId), leaderMemberId: undefined },
          { ...updatedDepartments.get(old.departmentId), leaderMemberId: undefined },
        )) reject('Departments with started members retain their configuration in this Session', 'MEMBER_STARTED')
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
   * Submit a global proposal for user confirmation; accepted running or returned workflows use node task-evidence confirmations.
   * Changing accepted scope requires the exact running or returned attempt and scope.reason; rejection records no review.
   * @param agent - Live root coordinator.
   * @param request - New content, expected revision and an explicit workflowChange only for changed accepted scope.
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
      const { expectedRevision: _expected, workflowChange, ...payload } = input
      if (workflowChange !== undefined) {
        const workflow = view.workflow
        if (!workflow || workflow.id !== workflowChange.instanceId || workflow.attempt !== workflowChange.attempt ||
          (workflow.status !== 'running' && workflow.status !== 'returned'))
          reject('Scope changes require the current accepted workflow instance and attempt; reload workflow progress', 'STALE_REVISION')
      } else if (view.workflow?.status === 'running' || view.workflow?.status === 'returned') {
        reject('Complete the real assigned tasks, call advanceWorkflow to collect their evidence, and ask the user to confirm the node through decideNode. '
          + 'A returned process requires the user to review and resume it first. '
          + 'Use workflowChange with scope.reason only when changing the accepted workflow scope.', 'WORKFLOW_NODE_REVIEW_REQUIRED')
      }
      const candidate = {
        ...payload,
        revision: (view.review?.revision ?? 0) + 1,
        status: 'pending',
      }
      const review: TeamReviewView = 'scope' in payload
        ? schema.deliverableReview.parse(candidate) : schema.review.parse(candidate)
      validateDeliveryReview(view, review, assignments)
      if (review.stage) await this.adoptDelivery(agent)
      if (review.stage === 'acceptance') await this.validateAcceptance(agent, review, active)
      if (review.stage === 'acceptance') this.checkAcceptanceTasks(agent, review)
      this.appendReview(agent, review)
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
        reject('This proposal cannot be decided after staged delivery adoption; submit an architecture proposal', 'STAGE_REQUIRED')
      const review = {
        ...view.review,
        status: input.decision === 'approve' ? ('approved' as const) : ('changes-requested' as const),
        ...(input.feedback ? { feedback: input.feedback } : {}),
      }
      if (review.scope !== undefined) schema.deliverableReview.parse(review)
      else schema.review.parse(review)
      if (review.stage === 'acceptance' && review.status === 'approved') {
        await this.validateAcceptance(agent, review, active)
        this.checkAcceptanceTasks(agent, review)
      }
      this.appendReview(agent, review)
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
   * Append each decision using the same event type as its proposal.
   * @param agent - Root coordinator for the review.
   * @param review - Validated proposal or exact human decision.
   */
  private appendReview(agent: Agent, review: TeamReviewView): void {
    if (review.scope !== undefined) agent.session.append('workspace-team/deliverable-review', review)
    else agent.session.append('workspace-team/review', review)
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
   * Retire one stopped member task from an earlier attempt without approving or resuming its returned workflow.
   * @param agent - User-authorized live root coordinator.
   * @param request - Displayed workflow, workspace and task revisions.
   * @param signal - Cancellation before recording the task tombstone.
   * @returns Workspace with its workflow still returned; task updates publish through the task projection.
   * @throws TEAM_TASK_PERSISTENCE_UNCONFIRMED when a visible tombstone has unconfirmed durability; inspect the task before further action.
   */
  @Remote
  async retireWorkflowTask(agent: Agent, request: RetireTeamWorkflowTask, signal?: AbortSignal): Promise<TeamWorkspaceView> {
    const input = schema.retireWorkflowTask.parse(request)
    return this.run(agent, signal, async (active) => {
      const { view, assignments } = this.current(agent, input.expectedRevision)
      const workflow = view.workflow
      if (!workflow || workflow.id !== input.instanceId || workflow.attempt !== input.attempt)
        reject('The displayed workflow attempt changed; inspect the current workflow', 'STALE_REVISION')
      if (workflow.status !== 'returned') reject('Only a returned workflow has tasks to retire', 'RECOVERY_UNAVAILABLE')
      const assignment = assignments.find(row => row.taskId === input.taskId && row.status === 'accepted' &&
        row.request.workflow?.instanceId === workflow.id && row.request.workflow.attempt < workflow.attempt)
      if (!assignment) reject('This task is not an accepted assignment from an earlier attempt of this workflow', 'RECOVERY_UNAVAILABLE')
      try {
        await this.ctx.agentTeams.retireTaskByUser(agent, {
          taskId: input.taskId, expectedRevision: input.taskRevision, ownerId: assignment.sessionId,
        }, active)
      } catch (cause: unknown) {
        if (cause instanceof TeamError && cause.code === 'TEAM_TASK_PERSISTENCE_UNCONFIRMED')
          throw new RemoteError('TEAM_TASK_PERSISTENCE_UNCONFIRMED', cause.message, { taskId: input.taskId }, { cause })
        throw cause
      }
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
   * Admit a version for the synchronous profile-settings update.
   * @param template - proposed template from the editor.
   * @param signal - cancellation before caching the validated XML.
   */
  @Remote
  async validateWorkflowTemplate(template: TeamWorkflowTemplate, signal?: AbortSignal): Promise<void> {
    const input = schema.template.parse(template)
    const graph = await parseWorkflow(input.xml)
    signal?.throwIfAborted()
    if (this.admittedTemplates.size >= 128) {
      const saved = new Set((readProfileRoster(this.config).templates ?? []).map(row => createHash('sha256').update(row.xml).digest('hex')))
      const expired = [...this.admittedTemplates.keys()].find(key => !saved.has(key))
      if (expired) this.admittedTemplates.delete(expired)
    }
    this.admittedTemplates.set(createHash('sha256').update(input.xml).digest('hex'),
      graph.nodes.flatMap(node => node.departmentId ? [node.departmentId] : []))
  }

  /** Activities whose recorded results depend on the returned activity, including itself. */
  private downstreamNodes(instance: TeamWorkflowInstance, target: string): Set<string> {
    const descendants = new Set([target])
    for (const node of instance.graph.nodes) {
      if (instance.graph.edges.some(edge => descendants.has(edge.from) && edge.to === node.id)) descendants.add(node.id)
    }
    return descendants
  }

  /** Only returned activities and their downstream results require new assignments. */
  private returnWorkflow(instance: TeamWorkflowInstance, reset: Set<string>, assignments: TeamAssignment[]): void {
    const pending = new Map(instance.nodes.filter(node => node.status === 'ready' && !reset.has(node.nodeId))
      .map(node => [node.nodeId, node.assignmentAttempt ?? instance.attempt]))
    const assigned = new Set<string>()
    for (const assignment of assignments) {
      const link = assignment.request.workflow
      if (link?.instanceId === instance.id && assignment.status !== 'released' && pending.get(link.nodeId) === link.attempt)
        assigned.add(link.nodeId)
    }
    instance.nodes = instance.nodes.map((node) => {
      if (reset.has(node.nodeId)) return { nodeId: node.nodeId, status: 'waiting' }
      if (assigned.has(node.nodeId)) return { ...node, assignmentAttempt: node.assignmentAttempt ?? instance.attempt }
      return node
    })
    instance.attempt++
    instance.status = 'returned'
    instance.data = {}
  }

  /** Enforce relative, segment-aligned scope containment against a recorded grant. */
  private scopesWithin(request: readonly string[] = [], granted: readonly string[] = []): boolean {
    return request.every(path => !path.includes('\\') && path.split('/').every(part => part && part !== '.' && part !== '..') &&
      granted.some(prefix => path === prefix || path.startsWith(prefix + '/')))
  }

  /** Authorize a department target against the exact accepted BPMN attempt. */
  private workflowAllows(view: TeamWorkspaceView, request: DispatchTeamRequest): boolean {
    const instance = view.workflow
    const link = request.workflow
    if (!instance || !link || request.phase !== 'execution' || instance.status !== 'running' ||
      instance.id !== link.instanceId || instance.attempt !== link.attempt || request.reviewRevision !== instance.reviewRevision)
      return false
    const node = instance.graph.nodes.find(row => row.id === link.nodeId)
    const employee = view.members.find(row => row.id === request.memberId)
    return node?.kind === 'agent' && !!employee && (!node.departmentId || employee.departmentId === node.departmentId) &&
      instance.nodes.some(row => row.nodeId === node.id && row.status === 'ready' && !row.reviewTasks && row.assignmentAttempt === undefined) &&
      this.scopesWithin(request.writeScopes, node.writeScopes)
  }

  /** Require settlement before superseding an outstanding assignment or attempt. */
  private ensureSettled(agent: Agent, assignments: TeamAssignment[]): void {
    for (const row of assignments) {
      if (row.status === 'released') continue
      if (row.status !== 'accepted' || !row.taskId || this.ctx.agents.get(row.sessionId) ||
        !['completed', 'deleted'].includes(this.ctx.agentTeams.getTask(agent, row.taskId).status))
        reject('Settle or explicitly retire outstanding assignments first', 'WORKFLOW_BUSY')
    }
  }

  /** Persist a single transition before notifying callers. */
  private async recordProcess(
    agent: Agent, instance: TeamWorkflowInstance, decision?: string, flushFailureMessage?: string,
  ): Promise<TeamWorkspaceView> {
    agent.session.append('workspace-team/process', schema.processInstance.parse(instance))
    await this.flush(agent, flushFailureMessage)
    if (decision) agent.followup(createUserMessage({ source:{ kind:'user' },content:[{ type:'text',
      text:`Workflow ${instance.template.name} v${instance.template.version}, attempt ${instance.attempt}: ${decision}.` }] }))
    return this.getState(agent)
  }

  /**
   * Propose the exact XML version shown on the manager's canvas.
   * @param agent - root coordinator.
   * @param request - bounded automatic graph or manual BPMN template.
   * @param signal - cancellation before saving the proposal.
   * @returns Workspace with a pending plan.
   */
  @Remote
  async proposeWorkflow(agent: Agent, request: ProposeTeamWorkflow, signal?: AbortSignal): Promise<TeamWorkspaceView> {
    const input = schema.proposeWorkflow.parse(request)
    return this.run(agent, signal, async (active) => {
      const { view, assignments } = this.current(agent, input.expectedRevision)
      const template = 'template' in input ? input.template :
        { id: input.id, name: input.name, version: input.version, xml: workflowXml(input.graph) }
      const graph = await parseWorkflow(template.xml)
      if ('graph' in input && graph.nodes.some(node => input.graph.nodes.find(raw => raw.id === node.id)?.kind !== node.kind))
        reject('Graph gateways must match their incoming and outgoing connections', 'INVALID_WORKFLOW')
      if (graph.nodes.some(node => node.departmentId && !view.departments?.some(row => row.id === node.departmentId)))
        reject('Workflow references an unknown department', 'INVALID_WORKFLOW')
      const versions = [view.templates?.find(row => row.id === template.id), view.workflow?.template]
      for (const prior of versions) if (prior?.id === template.id && (template.version < prior.version ||
        (template.version === prior.version && !isDeepStrictEqual(template, prior))))
        reject('Changed templates require a new version', 'STALE_REVISION')
      this.ensureSettled(agent, assignments.filter(row => row.request.phase === 'execution'))
      active.throwIfAborted()
      return this.recordProcess(agent, {
        id: brandString<TeamWorkflowInstanceId>(randomUUID()), template, graph, status: 'proposed',
        attempt: 1, nodes: graph.nodes.map(node => ({ nodeId: node.id, status: 'waiting' })), data: {},
      })
    })
  }

  /**
   * Accept the displayed instance as the real user, retaining previously adopted review gates.
   * @param agent - user-authorized root.
   * @param request - exact instance and workspace revision.
   * @param signal - cancellation before saving the decision.
   * @returns Workspace with the approved process attempt.
   */
  @Remote
  async startWorkflow(agent: Agent, request: StartTeamWorkflow, signal?: AbortSignal): Promise<TeamWorkspaceView> {
    const input = schema.startWorkflow.parse(request)
    return this.run(agent, signal, async () => {
      const { view } = this.current(agent, input.expectedRevision)
      const instance = structuredClone(view.workflow)
      if (!instance || instance.id !== input.instanceId || !['proposed', 'returned'].includes(instance.status))
        reject('This process is not awaiting approval', 'STALE_REVISION')
      if (view.delivery ? (!view.delivery.prototype || view.review?.stage === 'acceptance' && view.review.status !== 'changes-requested') :
        (view.review && view.review.status !== 'approved')) reject('Current requirements approval is required', 'APPROVAL_REQUIRED')
      if (instance.status === 'returned') {
        const assignments = this.current(agent).assignments.filter(row => row.request.workflow?.instanceId === instance.id)
        this.ensureSettled(agent, assignments)
        const carried = new Map(instance.nodes.flatMap(node => node.status === 'ready' && !node.reviewTasks &&
          node.assignmentAttempt !== undefined ? [[node.nodeId, node.assignmentAttempt] as const] : []))
        const seen = new Set<string>()
        const retained = new Set<string>()
        for (const row of assignments) {
          const link = row.request.workflow
          if (!link || carried.get(link.nodeId) !== link.attempt) continue
          seen.add(link.nodeId)
          if (row.status !== 'released' && (!row.taskId || this.ctx.agentTeams.getTask(agent, row.taskId).status !== 'deleted'))
            retained.add(link.nodeId)
        }
        for (const node of instance.nodes) {
          if (!carried.has(node.nodeId)) continue
          if (!seen.has(node.nodeId)) reject('Retained process activity is missing its original assignment', 'STATE_INVALID')
          if (!retained.has(node.nodeId)) delete node.assignmentAttempt
        }
      }
      instance.status = 'running'
      instance.reviewRevision = view.delivery?.prototype?.revision ?? view.review?.revision ?? instance.template.version
      routeWorkflow(instance)
      return this.recordProcess(agent, instance, 'approved')
    })
  }

  /**
   * Decide a ready human activity and record a new attempt on return.
   * @param agent - user-authorized root.
   * @param request - exact attempt, activity and decision.
   * @param signal - cancellation before publication.
   * @returns Workspace with the recorded decision.
   */
  @Remote
  async decideNode(agent: Agent, request: DecideTeamWorkflowNode, signal?: AbortSignal): Promise<TeamWorkspaceView> {
    const input = schema.decideNode.parse(request)
    return this.run(agent, signal, async () => {
      const { view, assignments } = this.current(agent, input.expectedRevision)
      const instance = structuredClone(view.workflow)
      if (!instance || instance.id !== input.instanceId || instance.attempt !== input.attempt || instance.status !== 'running')
        reject('This workflow attempt is no longer active', 'STALE_REVISION')
      const row = instance.nodes.find(node => node.nodeId === input.nodeId)
      const node = instance.graph.nodes.find(candidate => candidate.id === input.nodeId)
      const workReview = node?.kind === 'agent' && node.reviewRequired === true && !!row?.evidence && !!row.reviewTasks
      if (row?.status !== 'ready' || (node?.kind !== 'approval' && !workReview))
        reject('A ready approval or completed work result is required', 'APPROVAL_REQUIRED')
      if (input.decision === 'return') {
        const target = input.reworkNodeId
        if (!target || (!(workReview && target === input.nodeId) &&
          !instance.nodes.some(node => node.nodeId === target && node.status === 'completed')))
          reject('Select a completed predecessor for rework', 'INVALID_WORKFLOW')
        const descendants = this.downstreamNodes(instance, target)
        if (!descendants.has(input.nodeId)) reject('Rework target is outside this activity path', 'INVALID_WORKFLOW')
        this.ensureSettled(agent, assignments.filter(item => item.request.workflow?.instanceId === instance.id))
        this.returnWorkflow(instance, descendants, assignments)
        const approval = instance.nodes.find(node => node.nodeId === input.nodeId)
        if (approval && input.feedback) approval.evidence = input.feedback
      } else {
        if (row.reviewTasks) {
          const byTask = new Map(assignments.map(item => [item.taskId, item]))
          for (const snapshot of row.reviewTasks) {
            const assignment = byTask.get(snapshot.taskId)
            const task = this.ctx.agentTeams.getTask(agent, snapshot.taskId)
            if (assignment?.status !== 'accepted' || assignment.request.workflow?.instanceId !== instance.id ||
              assignment.request.workflow.nodeId !== row.nodeId || this.ctx.agents.get(assignment.sessionId) ||
              task.status !== 'completed' || task.ownerId !== assignment.sessionId || task.revision !== snapshot.revision)
              reject('The displayed work result has changed; inspect the task before returning it for rework', 'STALE_REVISION')
          }
        }
        row.status = 'completed'
        if (input.feedback && !workReview) row.evidence = input.feedback
        routeWorkflow(instance)
      }
      return this.recordProcess(agent, instance, `${input.nodeId} ${input.decision}${input.feedback ? ': ' + input.feedback : ''}`)
    })
  }

  /**
   * Advance ready agent activities using their completed board tasks and recorded member output.
   * @param agent - exact root coordinator.
   * @param request - displayed attempt and immutable named routing facts.
   * @param signal - cancellation while reading evidence.
   * @returns Current workflow progress.
   */
  async advanceWorkflow(agent: Agent, request: AdvanceTeamWorkflow, signal?: AbortSignal): Promise<TeamWorkspaceView> {
    const input = schema.advanceWorkflow.parse(request)
    return this.run(agent, signal, async (active) => {
      const workspace = this.current(agent, input.expectedRevision)
      const workflow = workspace.view.workflow
      if (!workflow || workflow.id !== input.instanceId || workflow.attempt !== input.attempt || workflow.status !== 'running')
        reject('This workflow attempt is no longer active', 'STALE_REVISION')
      return await this.collectWorkflowEvidence(agent, workspace, workflow, active, { request: input }) ?? this.getState(agent)
    })
  }

  /** Read the successful member response associated with this assignment's delivery marker. */
  private async assignmentEvidence(agent: Agent, assignment: TeamAssignment, active: AbortSignal): Promise<string | undefined> {
    if (!assignment.deliveryToken) reject('Accepted workflow task requires a delivery token', 'STATE_INVALID')
    const marker = DISPATCH_MARKER_PREFIX + assignment.deliveryToken
    using observed = await this.ctx.sessionQuery.observeSession(assignment.sessionId, { signal: active, projectionMode: 'none' })
    let received = false
    let evidence: string | undefined
    let candidate: string | undefined
    for (const event of observed.events) {
      if (event.seq < observed.inheritedEventCount) continue
      if (event.type === 'user/message' && (event.data.source.kind === 'user' || event.data.source.kind === 'agent-message')) {
        received = event.data.source.kind === 'agent-message' && event.data.source.senderSessionId === agent.id &&
          event.data.content.some(block => block.type === 'text' && block.text === marker)
      }
      if (received && event.type === 'assistant/message') {
        const text = event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').trim()
        candidate = text.slice(0, 65536) || undefined
      }
      if (received && event.type === 'turn/end') {
        evidence = event.data.reason.kind === 'completed' ? candidate : undefined
        received = false
        candidate = undefined
      }
    }
    return evidence
  }

  /** Check every board version and member stop before using a prepared result. */
  private workflowTasksMatch(agent: Agent, tasks: TeamWorkflowPreparation['tasks']): boolean {
    return tasks.every((row) => {
      const task = this.ctx.agentTeams.getTask(agent, row.taskId)
      return task.revision === row.revision && task.ownerId === row.sessionId && task.status === 'completed' &&
        !this.ctx.agents.get(row.sessionId)
    })
  }

  /** Collect evidence under the root queue and recheck task revisions before publishing it. */
  private async collectWorkflowEvidence(
    agent: Agent,
    workspace: WorkspaceState,
    workflow: TeamWorkflowInstance,
    active: AbortSignal,
    options: { request?: AdvanceTeamWorkflow; settledNodeId?: string } = {},
  ): Promise<TeamWorkspaceView | undefined> {
    const instance = structuredClone(workflow)
    const pending = workspace.preparedWorkflow
    const recover = pending?.baseRevision === workspace.view.revision && pending.target.id === workflow.id &&
      pending.target.attempt === workflow.attempt && this.workflowTasksMatch(agent, pending.tasks)
    if (recover) instance.data = { ...pending.target.data }
    const data = options.request?.data
    for (const [key, value] of Object.entries(data ?? {})) {
      if (Object.hasOwn(instance.data, key) && instance.data[key] !== value)
        reject('A recorded routing fact cannot change within an attempt', 'INVALID_WORKFLOW')
    }
    instance.data = { ...instance.data, ...data }
    const confirmed: TeamWorkflowPreparation['tasks'] = []
    for (const node of instance.graph.nodes) {
      const state = instance.nodes.find(row => row.nodeId === node.id)
      if (!recover && options.settledNodeId !== undefined && node.id !== options.settledNodeId) continue
      if (node.kind !== 'agent' || state?.status !== 'ready' || state.reviewTasks) continue
      const rows = workspace.assignments.filter(row => row.request.workflow?.instanceId === instance.id &&
        row.request.workflow.attempt === (state.assignmentAttempt ?? instance.attempt) && row.request.workflow.nodeId === node.id &&
        row.status !== 'released')
      const parent = rows.findLast(row => !row.request.parentTaskId)
      const handedOver = new Set(rows.flatMap(row => row.request.handoverFromTaskId ? [row.request.handoverFromTaskId] : []))
      const activeRows = rows.filter(row => !row.taskId || !handedOver.has(row.taskId))
      const candidates = activeRows.flatMap((row) => {
        if (!row.taskId || row.status !== 'accepted' || this.ctx.agents.get(row.sessionId)) return []
        const task = this.ctx.agentTeams.getTask(agent, row.taskId)
        return task.status === 'completed' && task.ownerId === row.sessionId
          ? [{ taskId: task.id, sessionId: row.sessionId, revision: task.revision }] : []
      })
      if (!parent || candidates.length !== activeRows.length) continue
      let evidence: string | undefined
      for (const assignment of activeRows) {
        const output = await this.assignmentEvidence(agent, assignment, active)
        if (!output) {
          evidence = undefined
          break
        }
        if (assignment === parent) evidence = output
      }
      if (!evidence) continue
      confirmed.push(...candidates)
      state.evidence = evidence
      if (node.reviewRequired) state.reviewTasks = candidates.map(({ taskId, revision }) => ({ taskId, revision }))
      else state.status = 'completed'
    }
    if (recover) {
      const verified = new Map(confirmed.map(row => [row.taskId, row]))
      if (pending.tasks.some(row => !isDeepStrictEqual(row, verified.get(row.taskId)))) {
        if (options.request) reject('Prepared activity evidence is no longer available', 'STALE_REVISION')
        return
      }
    }
    routeWorkflow(instance)
    if (isDeepStrictEqual(instance, workflow)) return
    const eligible = () => {
      active.throwIfAborted()
      const current = this.current(agent, undefined, false)
      if (current.view.revision === workspace.view.revision && current.view.workflow?.id === workflow.id &&
        current.view.workflow.attempt === workflow.attempt && current.view.workflow.status === 'running' &&
        current.view.enabled && !current.view.failure &&
        this.ctx.agentTeams.isEnabled(agent) && this.workflowTasksMatch(agent, confirmed)) return true
      if (options.request) reject('Activity evidence changed during review; refresh workflow progress', 'STALE_REVISION')
      return false
    }
    if (!eligible()) return
    const preparation = { baseRevision: workspace.view.revision, target: instance, tasks: confirmed }
    if (!isDeepStrictEqual(preparation, pending))
      agent.session.append('workspace-team/process-prepared', schema.preparedWorkflow.parse(preparation))
    await this.flush(agent, 'Workflow progress is awaiting a durable checkpoint. Retry progress collection.')
    if (!eligible()) return
    return this.recordProcess(agent, instance, undefined,
      'The workflow decision was saved, but its publication checkpoint failed. Refresh the workspace before retrying.')
  }

  /**
   * Deliver a planning or approved execution assignment exactly once per request identity.
   * @param actor - Exact live coordinator or department head.
   * @param request - Member assignment, idempotency identity and applicable approved revision.
   * @param signal - Cancellation before cross-Session delivery.
   * @returns Accepted assignment and child Session identities.
   */
  async dispatch(
    actor: Agent,
    request: DispatchTeamRequest,
    signal?: AbortSignal,
  ): Promise<TeamDispatchReceipt> {
    const input = schema.dispatchRequest.parse(request)
    const agent = this.ctx.subagents.rootOf(actor)
    return this.run(agent, signal, async (active) => {
      const { view, assignments, safeReservations } = this.current(agent, undefined, false)
      const member = view.members.find(row => row.id === input.memberId)
      if (!member) reject('Unknown roster member', 'MEMBER_NOT_FOUND')
      const prior = assignments.find(row => row.request.requestId === input.requestId)
      if (prior && (prior.delegatedBy ?? agent.id) !== actor.id) reject('Dispatch belongs to another caller', 'REQUEST_CONFLICT')
      if (prior && !isDeepStrictEqual(prior.request, input))
        reject('Assignment request identity already used with different content', 'REQUEST_CONFLICT')
      if (prior?.status === 'released')
        reject('This request has been retired by the user; choose a new request identity', 'REQUEST_RETIRED')
      const department = view.departments?.find(row => row.id === member.departmentId)
      const staged = view.delivery !== undefined || input.planningStage !== undefined || input.workKind !== undefined
      const checkGrant = () => {
        this.current(agent)
        if (actor !== agent) {
          if (!this.isDepartmentHead(actor)) reject('This operation requires the root coordinator or a department head', 'ROOT_REQUIRED')
          const parent = assignments.find(row => row.taskId === input.parentTaskId)
          if (input.handoverFromTaskId || !input.parentTaskId ||
            !department || !parent || parent.status !== 'accepted' || parent.sessionId !== actor.id ||
            parent.request.memberId !== department.leaderMemberId || parent.request.parentTaskId ||
            this.projection.stateOf(agent.session).revokedParents?.includes(parent.request.requestId) ||
            member.id === parent.request.memberId || input.phase !== parent.request.phase ||
            input.planningStage !== parent.request.planningStage || (input.phase === 'execution' && !this.canExecute(actor)) ||
            input.reviewRevision !== parent.request.reviewRevision || input.workKind !== parent.request.workKind ||
            !isDeepStrictEqual(input.workflow, parent.request.workflow) ||
            !this.scopesWithin(input.writeScopes, parent.request.writeScopes)) reject('Assignment exceeds department delegation', 'DELEGATION_DENIED')
          const entered = this.projection.stateOf(actor.session).received
          if (!parent.deliveryToken || entered?.senderId !== agent.id || entered.marker !== DISPATCH_MARKER_PREFIX + parent.deliveryToken)
            reject('The head has not received the parent assignment', 'DELEGATION_DENIED')
          const parentTask = this.ctx.agentTeams.getTask(agent, input.parentTaskId)
          if (parentTask.ownerId !== actor.id || parentTask.status !== 'in_progress' ||
            !this.scopesWithin(input.writeScopes, parentTask.writeScopes) ||
            assignments.findLast(row => row.sessionId === actor.id && row.status === 'accepted') !== parent)
            reject('Parent assignment must be current and in progress', 'DELEGATION_DENIED')
        } else if (input.parentTaskId || (department && department.leaderMemberId !== member.id))
          reject('Department assignments require its enabled department head', 'DEPARTMENT_HEAD_REQUIRED')
        const handedOver = input.handoverFromTaskId && assignments.find(row => row.taskId === input.handoverFromTaskId)
        if (input.handoverFromTaskId) {
          if (!handedOver || !department || handedOver.request.parentTaskId || handedOver.status !== 'accepted' ||
            !this.projection.stateOf(agent.session).revokedParents?.includes(handedOver.request.requestId) ||
            !view.members.some(row => row.id === handedOver.request.memberId && row.departmentId === department.id) ||
            handedOver.request.phase !== input.phase || handedOver.request.reviewRevision !== input.reviewRevision ||
            handedOver.request.planningStage !== input.planningStage || handedOver.request.workKind !== input.workKind ||
            !isDeepStrictEqual(handedOver.request.workflow, input.workflow) ||
            !this.scopesWithin(input.writeScopes, handedOver.request.writeScopes) ||
            assignments.some(row => row !== prior && row.request.handoverFromTaskId === input.handoverFromTaskId))
            reject('Handover requires a settled former head task with matching approval and scope', 'DELEGATION_DENIED')
          if (prior?.status !== 'accepted')
            this.ensureSettled(agent, [handedOver, ...assignments.filter(row => row.request.parentTaskId === handedOver.taskId)])
        }
        if ((input.workflow || (view.workflow && input.phase === 'execution')) && !this.workflowAllows(view, input))
          reject('Assignment requires a ready activity in the approved process attempt', 'APPROVAL_REQUIRED')
        if (input.workflow && assignments.some(row => row !== prior && row.request.workflow?.instanceId === input.workflow?.instanceId &&
          row.request.workflow?.attempt === input.workflow?.attempt && (row.status === 'uncertain' || row.status === 'delivering')))
          reject('Resolve the uncertain delivery before dispatching further process tasks','DELIVERY_UNCONFIRMED')
        const priorHandovers = new Set(assignments.flatMap(row => row.request.handoverFromTaskId ? [row.request.handoverFromTaskId] : []))
        if (input.workflow && !input.parentTaskId && assignments.some(row => row !== prior && row !== handedOver &&
          (!row.taskId || !priorHandovers.has(row.taskId)) &&
          row.status !== 'released' && !row.request.parentTaskId && isDeepStrictEqual(row.request.workflow, input.workflow)))
          reject('This activity already has a department task', 'REQUEST_CONFLICT')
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
          input.phase === 'execution' && (!input.workflow || !!view.review) &&
          (view.review?.status !== 'approved' || view.review.revision !== input.reviewRevision)
        )
          reject('Execution requires the current approved requirements revision', 'APPROVAL_REQUIRED')
      }
      if (prior?.status === 'accepted' && prior.taskId) {
        await this.flush(agent)
        const receipt = { requestId: input.requestId, memberId: member.id, sessionId: prior.sessionId, taskId: prior.taskId }
        if (!view.enabled || !this.ctx.agentTeams.isEnabled(agent)) return receipt
        const task = this.ctx.agentTeams.getTask(agent, prior.taskId)
        if (task.status !== 'pending' || task.revision !== 1) return receipt
        try {
          checkGrant()
        } catch (error) {
          // The receipt remains valid after the grant permitting ownership repair expires.
          if (error instanceof HarnessError && error.code.startsWith('TEAM_WORKSPACE_')) return receipt
          throw error
        }
        await this.assignOwner(agent, receipt)
        return receipt
      }
      checkGrant()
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
        if (provider?.continuable !== true || !provider.capabilities.agentOptions)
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
      const round = { ...(deliveryRound !== undefined && { deliveryRound }),
        ...((actor !== agent || department || input.workflow) && { delegatedBy:actor.id }) }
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
            department, parentTaskId: input.parentTaskId, workflow: input.workflow, delegatedBy: round.delegatedBy,
            activity: input.workflow && view.workflow?.graph.nodes.find(row => row.id === input.workflow?.nodeId),
            taskId,
            phase: input.phase,
            reviewRevision: input.reviewRevision,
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

  /**
   * Admit an image for later selection in the profile Settings form.
   * @param request - Canonical base64 image and declared media type.
   * @param signal - Caller cancellation.
   * @returns The normalized attachment reference to save through Settings.
   */
  @Remote
  uploadAvatar(request: EncodedImageAttachment, signal: AbortSignal): Promise<ImageAttachmentRef> {
    return this.avatars.upload(request, signal)
  }

  /**
   * Read a current profile avatar by its attachment ID.
   * @param attachmentId - Reference ID cited by the current profile Settings roster.
   * @param signal - Caller cancellation.
   * @returns Verified image bytes in the binary response's `data` field.
   */
  @Remote
  readAvatar(attachmentId: AttachmentId, signal: AbortSignal): Promise<{ readonly data: Uint8Array }> {
    return this.avatars.readProfile(readProfileRoster(this.config), attachmentId, signal)
  }

  /**
   * Read an avatar from any accepted organization snapshot of the authorized root.
   * @param sessionId - Root Session whose history the caller may read.
   * @param attachmentId - Reference ID cited by that Session.
   * @param signal - Caller cancellation.
   * @returns Verified image bytes in the binary response's `data` field.
   */
  @Remote({ resources: { session: sessionId => [sessionId] } })
  readSessionAvatar(sessionId: SessionId, attachmentId: AttachmentId, signal: AbortSignal): Promise<{ readonly data: Uint8Array }> {
    return this.avatars.readSession(sessionId, attachmentId, signal)
  }
}

export default TeamWorkspaceService
