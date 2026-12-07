/** Role-team coordination tools and assignment-based tool policy. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TeamTaskId } from '@deepseek-ai/dsh-agent-team/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-team-workspace'
import type { TeamMemberId } from '@deepseek-ai/dsh-team-workspace/types'
import { defineTool, isJsonSchemaRecord, RUN_CODE_NAME, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { InferValue, ToolExecution, ValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'

/** Cordis plugin name. */
export const name = 'tool-team-workspace'

/** Services for selecting a participant's role and registering tools and policy. */
export const inject = ['agents', 'subagents', 'systemPrompt', 'teamWorkspace', 'tools']

/** Existing tools a composition offers to role-team participants. */
export interface Config {
  /** Tools for managing assignments, communications and progress. */
  coordinatorTools: string[]
  /** Additional tools for requirements analysis and planning. */
  planningTools?: string[]
  /** Tools unavailable to members even during approved execution. */
  memberDeniedTools?: string[]
}

/** Loader schema for the composition's role-specific tool lists. */
export const Config: z<Config> = z.object({
  coordinatorTools: z.array(z.string()).required(),
  planningTools: z.array(z.string()),
  memberDeniedTools: z.array(z.string()),
})

const READ = 'team_workspace_read'
const REQUEST_REVIEW = 'team_workspace_request_review'
const DISPATCH = 'team_workspace_dispatch'
const WORKSPACE_TOOLS = [READ, REQUEST_REVIEW, DISPATCH] as const
const SEND_MESSAGE = 'send_message'
const TOOL_DENIED = 'TEAM_WORKSPACE_TOOL_DENIED'

const BOARD_GUIDANCE = ' Keep task goals, plans, key conclusions and final deliverables on the shared task board.'
  + ' Keep full conversations, tool outputs and source documents in your own Session.'
  + ' Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.'

const COORDINATOR_GUIDANCE = 'You coordinate the configured team. Assign work, route questions, track dependencies and report progress; leave specialist proposals to the responsible members.'
  + ' Ask the user to configure the team if the roster lacks a needed role.'
  + ' For new delivery work, begin with architecture planning. Have the product manager, project manager and architect discuss the request through peer messages and produce distinct product, project and technical architecture diagrams as complete self-contained HTML/SVG artifacts.'
  + ' Collect requirements, acceptance criteria, work breakdown, dependencies and technical decisions with those diagrams, and request the user\'s architecture approval.'
  + ' Only after architecture approval, ask the product manager for a complete self-contained HTML prototype based on that revision, then request the user\'s separate prototype approval.'
  + ' Only after prototype approval, have the project manager and architect coordinate development and testing; you dispatch their assignments against the approved prototype.'
  + ' After development and testing, assign product, project and architecture acceptance work. Failed checks return to repair and renewed acceptance; do not reuse reports from an earlier delivery round.'
  + ' When the current round\'s three acceptance tasks have completed with passing evidence and the members have settled, submit their reports for the user\'s final acceptance.'
  + ' Copy each acceptance report from that member\'s actual task response; never invent or rewrite its verdict or evidence.'
  + ' A user return requires repairs and new internal acceptance. Report delivery complete only after the user\'s final approval.'
  + ' Route development and testing questions to the project manager or architect first.'
  + ' If they cannot resolve a question, collect the open choices for the user; do not guess key business decisions.'
  + ' When scope or a proposal changes, pause dependent execution and submit a new review.'
  + ' Use peer messages for clarification and progress. Route new work through an assignment.'
  + BOARD_GUIDANCE
const MEMBER_GUIDANCE = 'Use your configured role, instructions and assignment to determine your responsibilities and phase.'
  + ' Exchange questions with the team using peer messages.'
  + ' During architecture planning, the product manager supplies the product architecture, requirements and acceptance criteria; the project manager supplies the project architecture, delivery solution and dependencies; the architect supplies the technical architecture.'
  + ' Return distinct self-contained HTML/SVG diagrams with readable labels and relationships, rather than only describing a diagram.'
  + ' After the user approves the architecture, the product manager returns a complete self-contained HTML prototype with its page layout, navigation and important states for a separate user review.'
  + ' Planning returns these serialized artifacts through messages and keeps the existing planning tool permissions; it does not write or run a project.'
  + ' Other configured roles follow their assigned responsibilities.'
  + ' Reconcile proposals with the responsible members and send the actual deliverables to the coordinator.'
  + ' Only after prototype approval, the project manager and architect coordinate development and testing and ask the coordinator to dispatch assignments.'
  + ' Perform execution only within an accepted execution assignment.'
  + ' Developers and testers ask the project manager or architect about ambiguities first.'
  + ' If they cannot resolve a question, send the open choices to the coordinator for the user\'s decision; do not guess key business decisions.'
  + ' When scope or a proposal changes, pause dependent execution and ask the coordinator to submit a new review.'
  + ' After implementation, the product manager, project manager and architect each perform their assigned acceptance checks and report the actual evidence, task id, delivery round and pass or fail result.'
  + ' For every acceptance task, return one plain JSON object as your complete final response, without a code fence or surrounding text: {"taskId":"<assigned task id>","area":"product|project|architecture","result":"passed|failed","content":"<actual checks and evidence>"}. Choose the area matching your acceptance assignment and use passed or failed for the actual verdict. Report failures in this same format so repair is required before renewed acceptance.'
  + ' Failed acceptance requires communication, repairs and another acceptance round. A user return also requires new reports; previous passing evidence cannot stand in for checking the repaired work.'
  + ' Send the three passing reports to the coordinator for the user\'s final decision; do not approve delivery on the user\'s behalf.'
  + ' Report progress, blockers and results to the coordinator.'
  + BOARD_GUIDANCE

const ARTIFACT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['product-architecture', 'project-architecture', 'technical-architecture', 'prototype'], required: true },
    memberId: { type: 'string', required: true },
    title: { type: 'string', required: true },
    html: { type: 'string', required: true },
  },
} as const

const REPORT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    area: { type: 'string', enum: ['product', 'project', 'architecture'], required: true },
    memberId: { type: 'string', required: true },
    taskId: { type: 'string', required: true },
    result: { type: 'string', enum: ['passed'], required: true },
    content: { type: 'string', required: true },
  },
} as const

const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    revision: { type: 'integer', required: true },
    status: { type: 'string', enum: ['pending', 'approved', 'changes-requested'], required: true },
    content: { type: 'string', required: true },
    feedback: { type: 'string' },
    stage: { type: 'string', enum: ['architecture', 'prototype', 'acceptance'] },
    baseRevision: { type: 'integer' },
    deliveryRound: { type: 'integer' },
    artifacts: { type: 'array', items: ARTIFACT_SCHEMA },
    reports: { type: 'array', items: REPORT_SCHEMA },
  },
} as const

const MEMBER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    name: { type: 'string', required: true },
    role: { type: 'string', required: true },
    model: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        provider: { type: 'string', required: true },
        model: { type: 'string', required: true },
        reasoningEffort: { type: 'string' },
      },
    },
    sessionId: { type: 'string' },
  },
} as const

const READ_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    revision: { type: 'integer', required: true },
    members: { type: 'array', items: MEMBER_SCHEMA, required: true },
    review: REVIEW_SCHEMA,
    delivery: {
      type: 'object', additionalProperties: false,
      properties: {
        version: { type: 'integer', required: true },
        round: { type: 'integer', required: true },
        architecture: REVIEW_SCHEMA,
        prototype: REVIEW_SCHEMA,
      },
    },
    instructions: { type: 'string' },
    failure: { type: 'string' },
  },
} as const

const REQUEST_REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    revision: { type: 'integer', required: true },
    review: {
      type: 'object',
      additionalProperties: false,
      properties: {
        revision: { type: 'integer', required: true },
        status: { type: 'string', enum: ['pending', 'approved', 'changes-requested'], required: true },
        stage: { type: 'string', enum: ['architecture', 'prototype', 'acceptance'] },
      },
    },
  },
} as const

const RECEIPT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    requestId: { type: 'string', required: true },
    memberId: { type: 'string', required: true },
    taskId: { type: 'string', required: true },
    sessionId: { type: 'string', required: true },
  },
} as const

/** Canonical output with compact JSON for the model and a standard tool card. */
function jsonOutput<const S extends ValueSchemaSpec>(schema: S) {
  return { schema, render: (_args: unknown, value: InferValue<S>): [{ type: 'text'; text: string }] => [{ type: 'text', text: JSON.stringify(value) }] }
}

type Role = 'coordinator' | 'planning' | 'execution' | 'outside-roster'

/**
 * Scope role-team tools and enforce the coordinator and member tool sets at execution.
 * @param ctx - context carrying the workspace, Agents, and prompt and tool registries.
 * @param config - existing tool names allowed or denied for each participant role.
 */
export function apply(ctx: Context, config: Config): void {
  const coordinatorNames = new Set<string>([...WORKSPACE_TOOLS, ...config.coordinatorTools])
  const memberDenied = new Set<string>([...WORKSPACE_TOOLS, ...(config.memberDeniedTools ?? [])])
  const planningNames = new Set([...config.coordinatorTools, ...(config.planningTools ?? [])].filter(tool => !memberDenied.has(tool)))
  const local = new AgentToolRegistry()
  const masks = new Map<Agent, { role: Role; remove: () => void }>()

  const workspaceRoot = (agent: Agent): Agent | undefined => {
    try {
      return ctx.subagents.rootOf(agent)
    } catch (error: unknown) {
      if (!(error instanceof SubagentError) || error.code !== 'UNAUTHORIZED') throw error
      // A child may be restored independently of a live team.
      return undefined
    }
  }
  const roleOf = (agent: Agent | undefined, use: 'declaration' | 'execution' = 'execution'): Role | undefined => {
    if (agent === undefined) return undefined
    const root = workspaceRoot(agent)
    if (root === undefined) return undefined
    const state = ctx.teamWorkspace.getState(root)
    if (!state.enabled) return undefined
    if (root === agent) return 'coordinator'
    if (!state.members.some(member => member.sessionId === agent.id)) return 'outside-roster'
    const execution = use === 'declaration' ? ctx.teamWorkspace.canOfferExecutionTools(agent) : ctx.teamWorkspace.canExecute(agent)
    return execution ? 'execution' : 'planning'
  }
  const coordinator = (agent: Agent | undefined): Agent => {
    if (agent === undefined) throw new ToolContextUnavailableError('Team coordination requires a calling Agent.')
    if (roleOf(agent) !== 'coordinator') throw new HarnessError('Only the coordinator of an enabled team can use this tool.', TOOL_DENIED)
    return agent
  }
  const clearMask = (agent: Agent): void => {
    const mask = masks.get(agent)
    masks.delete(agent)
    mask?.remove()
  }
  const sync = (agent: Agent): void => {
    const role = roleOf(agent, 'declaration')
    if (role === masks.get(agent)?.role) return
    clearMask(agent)
    local.set(agent, role === 'coordinator' ? WORKSPACE_TOOLS : [])
    if (role === undefined) return
    const remove = agent.ctx.tools.restrict(role === 'execution'
      ? { deny: [...memberDenied] }
      : { allow: role === 'coordinator' ? [...coordinatorNames] : role === 'planning' ? [...planningNames] : [] })
    masks.set(agent, { role, remove })
  }

  const denial = (exec: Pick<ToolExecution, 'agent' | 'name'>): string | undefined => {
    const role = roleOf(exec.agent)
    if (role === undefined) return undefined
    if (role === 'outside-roster') return 'This agent is outside the configured team roster.'
    // PTC applies the same guard to each tool called inside its program.
    if (exec.name === RUN_CODE_NAME) return undefined
    if (role === 'coordinator') return coordinatorNames.has(exec.name) ? undefined : 'Assign this work to a configured member.'
    if (memberDenied.has(exec.name)) return 'Ask the coordinator to assign work to a configured member.'
    if (role === 'planning' && !planningNames.has(exec.name)) return 'This tool requires an execution assignment for the approved requirements.'
    return undefined
  }
  ctx.tools.guard((exec) => {
    const reason = denial(exec)
    return reason === undefined ? undefined : { reason, info: { name: 'HarnessError', code: TOOL_DENIED } }
  })

  ctx.on('tools/execute', async (exec, next) => {
    const reason = denial(exec)
    if (reason !== undefined) throw new HarnessError(reason, TOOL_DENIED)
    const agent = exec.agent
    const args = exec.arguments
    if (exec.name === SEND_MESSAGE && agent !== undefined && isJsonSchemaRecord(args) && typeof args.agent === 'string') {
      const root = workspaceRoot(agent)
      if (root !== undefined && ctx.teamWorkspace.getState(root).enabled) {
        const target = await ctx.subagents.resolveName(agent, args.agent, exec.signal)
        if (target !== root.id && !ctx.teamWorkspace.getState(root).members.some(member => member.sessionId === target)) {
          throw new HarnessError('Choose the coordinator or a configured team member as the recipient.', TOOL_DENIED)
        }
      }
    }
    return await next()
  })

  ctx.effect(() => local.register(defineTool({
    name: READ,
    description: 'Read the configured team, current review, approved delivery baselines and workspace revision.',
    parameters: { member_id: { type: 'string', description: 'Include the instructions for this roster member.' } },
    output: jsonOutput(READ_SCHEMA),
    isConcurrencySafe: () => true,
    execute(args, exec) {
      const { revision, members, review, delivery, failure } = ctx.teamWorkspace.getState(coordinator(exec.agent))
      const selected = args.member_id === undefined ? undefined : members.find(member => member.id === args.member_id)
      if (args.member_id !== undefined && selected === undefined) throw new ToolArgsError(['member_id must identify a person in the team roster'])
      return Promise.resolve({
        revision,
        members: members.map(({ id, name, role, model, sessionId }) => ({
          id, name, role, model, ...sessionId === undefined ? {} : { sessionId },
        })),
        ...selected === undefined ? {} : { instructions: selected.instructions },
        ...review === undefined ? {} : { review },
        ...delivery === undefined ? {} : { delivery },
        ...failure === undefined ? {} : { failure },
      })
    },
  })), `team-workspace.${READ}`)

  ctx.effect(() => local.register(defineTool({
    name: REQUEST_REVIEW,
    description: 'Submit architecture, prototype or final acceptance for the user\'s decision. Returns the pending review revision and stage.',
    parameters: {
      expected_revision: { type: 'integer', required: true, description: 'Current workspace revision from team_workspace_read.' },
      content: { type: 'string', required: true, description: 'Complete explanation and open decisions for this review. Include scope, acceptance criteria, dependencies and evidence appropriate to the stage.' },
      stage: { type: 'string', enum: ['architecture', 'prototype', 'acceptance'], description: 'Architecture starts staged delivery with three diagrams. Prototype follows architecture approval. Acceptance follows development, testing and three passing internal checks. Omit only for an existing legacy workflow.' },
      base_revision: { type: 'integer', description: 'Approved architecture revision for a prototype, or approved prototype revision for acceptance. Omit for architecture.' },
      delivery_round: { type: 'integer', description: 'Current delivery round from team_workspace_read; required for final acceptance.' },
      artifacts: {
        type: 'array', description: 'Three distinct architecture diagrams, or one complete product prototype. All review text, artifact HTML and reports together are limited to 65,536 serialized characters.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            kind: { type: 'string', enum: ['product-architecture', 'project-architecture', 'technical-architecture', 'prototype'], required: true, description: 'View represented by this artifact.' },
            member_id: { type: 'string', required: true, description: 'Configured member who supplied this deliverable.' },
            title: { type: 'string', required: true, description: 'Readable title for the user.' },
            html: { type: 'string', required: true, description: 'Complete self-contained HTML, with inline SVG for diagrams or page layout, navigation and states for a prototype. Do not return only a description or an external URL.' },
          },
        },
      },
      reports: {
        type: 'array', description: 'Required for final acceptance: product, project and architecture passing reports from distinct members and their completed acceptance tasks in the current round.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            area: { type: 'string', enum: ['product', 'project', 'architecture'], required: true, description: 'Acceptance responsibility covered.' },
            member_id: { type: 'string', required: true, description: 'Configured member who performed the acceptance.' },
            task_id: { type: 'string', required: true, description: 'Completed acceptance assignment for this member, prototype revision and delivery round.' },
            result: { type: 'string', enum: ['passed'], required: true, description: 'Failed checks require repair and renewed internal acceptance before a final submission.' },
            content: { type: 'string', required: true, description: 'Actual checks, results, evidence and remaining limitations in Markdown.' },
          },
        },
      },
    },
    output: jsonOutput(REQUEST_REVIEW_SCHEMA),
    async execute(args, exec) {
      const { revision, review } = await ctx.teamWorkspace.requestReview(coordinator(exec.agent), {
        expectedRevision: args.expected_revision,
        content: args.content,
        ...args.stage === undefined ? {} : { stage: args.stage },
        ...args.base_revision === undefined ? {} : { baseRevision: args.base_revision },
        ...args.delivery_round === undefined ? {} : { deliveryRound: args.delivery_round },
        ...args.artifacts === undefined ? {} : { artifacts: args.artifacts.map(artifact => ({
          kind: artifact.kind, memberId: brandString<TeamMemberId>(artifact.member_id), title: artifact.title, html: artifact.html,
        })) },
        ...args.reports === undefined ? {} : { reports: args.reports.map(report => ({
          area: report.area, memberId: brandString<TeamMemberId>(report.member_id), taskId: brandString<TeamTaskId>(report.task_id),
          result: report.result, content: report.content,
        })) },
      }, exec.signal)
      return { revision, ...review === undefined ? {} : { review: { revision: review.revision, status: review.status,
        ...review.stage === undefined ? {} : { stage: review.stage } } } }
    },
  })), `team-workspace.${REQUEST_REVIEW}`)

  ctx.effect(() => local.register(defineTool({
    name: DISPATCH,
    description: 'Dispatch a planning or approved execution assignment to a configured team member. Returns the accepted task and member conversation identifiers.',
    parameters: {
      member_id: { type: 'string', required: true, description: 'Member id from team_workspace_read.' },
      phase: { type: 'string', required: true, enum: ['planning', 'execution'], description: 'Planning prepares architecture or prototype artifacts. Execution develops, tests or accepts the user\'s approved prototype.' },
      planning_stage: { type: 'string', enum: ['architecture', 'prototype'], description: 'Required for staged planning. Prototype planning needs current architecture approval; architecture planning starts a new delivery workflow.' },
      work_kind: { type: 'string', enum: ['development', 'acceptance'], description: 'Required for staged execution. Development includes implementation, tests and repairs. Acceptance records an independent specialist check in the current delivery round.' },
      subject: { type: 'string', required: true, description: 'Short assignment title.' },
      description: { type: 'string', required: true, description: 'Complete instructions and expected deliverable for this member.' },
      request_id: { type: 'string', required: true, description: 'Unique id for this assignment. Reuse it with the same arguments to retry delivery.' },
      review_revision: { type: 'integer', description: 'Approved prototype revision for staged execution, or the approved requirements revision for legacy execution.' },
      blocked_by: { type: 'array', items: { type: 'string' }, description: 'Task ids that must finish before this assignment can start.' },
      write_scopes: { type: 'array', items: { type: 'string' }, description: 'File or directory paths relative to the workspace that execution may change.' },
    },
    output: jsonOutput(RECEIPT_SCHEMA),
    execute(args, exec) {
      return ctx.teamWorkspace.dispatch(coordinator(exec.agent), {
        memberId: brandString<TeamMemberId>(args.member_id),
        requestId: args.request_id,
        phase: args.phase,
        subject: args.subject,
        description: args.description,
        ...args.planning_stage === undefined ? {} : { planningStage: args.planning_stage },
        ...args.work_kind === undefined ? {} : { workKind: args.work_kind },
        ...args.review_revision === undefined ? {} : { reviewRevision: args.review_revision },
        ...args.blocked_by === undefined ? {} : { blockedBy: args.blocked_by.map(brandString<TeamTaskId>) },
        ...args.write_scopes === undefined ? {} : { writeScopes: args.write_scopes },
      }, exec.signal)
    },
  })), `team-workspace.${DISPATCH}`)

  ctx.tools.include(local)
  ctx.effect(() => () => { for (const agent of masks.keys()) clearMask(agent) }, 'team-workspace: tool restrictions')
  ctx.on('agent/created', ({ agent }) => { sync(agent) })
  ctx.on('agent/disposed', ({ agent }) => { clearMask(agent) })
  ctx.on('subagent/start', ({ id }) => {
    const agent = ctx.agents.get(id)
    if (agent !== undefined) sync(agent)
  })
  ctx.on('session/event', (session, event) => {
    switch (event.type) {
      case 'agent/inbox/spliced':
      case 'user/message': {
        const agent = ctx.agents.get(session.id)
        if (agent !== undefined && session.header.origin === 'subagent') sync(agent)
        return
      }
      case 'workspace-team/configure':
      case 'workspace-team/delivery-workflow':
      case 'workspace-team/review':
      case 'workspace-team/assignment':
      case 'team/task':
      case 'team/mode':
        break
      default:
        return
    }
    for (const agent of ctx.agents.list()) {
      if (workspaceRoot(agent)?.session === session) sync(agent)
    }
  }, { global: true })

  ctx.systemPrompt.section({
    name: 'team-workspace:policy',
    order: ctx.systemPrompt.getSectionOrder('TEAM_POLICY'),
    retirement: 'The role-team coordination instructions no longer apply.',
    text: ({ agent }) => {
      switch (roleOf(agent)) {
        case 'coordinator': return COORDINATOR_GUIDANCE
        case 'planning':
        case 'execution': return MEMBER_GUIDANCE
        case 'outside-roster':
        case undefined: return ''
      }
    },
  })

  for (const agent of ctx.agents.list()) sync(agent)
}
