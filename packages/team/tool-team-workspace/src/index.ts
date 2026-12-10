/** Role-team coordination tools and assignment-based tool policy. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TeamTaskId } from '@deepseek-ai/dsh-agent-team/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-team-workspace'
import type { TeamMemberId, TeamWorkflowInstanceId } from '@deepseek-ai/dsh-team-workspace/types'
import { defineTool, isJsonSchemaRecord, RUN_CODE_NAME, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { InferValue, ToolExecution, ValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { registerWorkflowTools, WORKFLOW_PROGRESS_SCHEMA, WORKFLOW_TOOLS } from './workflow-tools.ts'

/** Cordis plugin name. */
export const name = 'tool-team-workspace'

/** Services for selecting a participant's role and registering tools and policy. */
export const inject = ['agents', 'subagents', 'systemPrompt', 'teamWorkspace', 'tools']

/** Exact tool names a composition authorizes for role-team participants. */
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
const WORKSPACE_TOOLS = [READ, REQUEST_REVIEW, DISPATCH, ...WORKFLOW_TOOLS] as const
const HEAD_TOOLS = [READ, DISPATCH] as const
const SEND_MESSAGE = 'send_message'
const TOOL_DENIED = 'TEAM_WORKSPACE_TOOL_DENIED'

const BOARD_GUIDANCE = ' Keep task goals, plans, key conclusions and final deliverables on the shared task board.'
  + ' Keep full conversations, tool outputs and source documents in your own Session.'
  + ' Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.'

const SOFTWARE_GUIDANCE = ' For software tasks only, select requirements, UX/UI and technical reviews according to the actual impact, using qualified configured contributors rather than fixed role names.'
  + ' A local correction or behavior-preserving refactor needs implementation and focused self-tests; add code review and QA coverage appropriate to its impact. Track defects through repair and verified closure.'
  + ' For a new system or changes requiring design, clarify requirements, then review needed UX flows, prototypes and UI, followed by the technical solution, API contract, database design, dependencies and risks. Implement against the user-approved scope; independent frontend and backend work may proceed in parallel against an agreed API contract.'
  + ' Outside an accepted BPMN workflow, submit the required reviews with human-readable scope labels in that order; do not reorder them to fit the older specialized workflow.'
  + ' Architecture views have different jobs: business-architecture shows actors, business domains and value-chain relationships; functional-architecture shows role or client features and module hierarchy; system-architecture shows application boundaries, interfaces and external dependencies; technical-architecture shows the actual technology layers and their dependencies; business-process shows steps, decisions, responsibilities and failure paths; data-architecture shows entities, primary and foreign keys, and relationship cardinality.'
  + ' A local change needs no diagram unless its impact requires one. A complete software system, including a simple system, needs at least business, system, technical and data views by technical review; complex software systems need all six.'
  + ' Explain the selected scope and omitted views to the user. Produce different content for each view, not the same boxes with new titles, and do not invent unrelated middleware.'
  + ' Return self-contained static HTML with native inline SVG text/tspan, shapes, lines and arrow markers; avoid foreignObject, use, external links and runtime diagram scripts.'
  + ' Use the user\'s language, clear groups and layers, labeled relationships and readable text; avoid overlapping nodes, clipped labels and color-only distinctions.'
  + ' When continuing an already adopted specialized software workflow, preserve its recorded architecture, prototype, execution and current-round acceptance gates. Its three acceptance perspectives are duties assigned to qualified configured people, not required role names; copy actual task evidence and obtain the user\'s final approval.'

const COORDINATOR_GUIDANCE = 'You are the general manager of the configured One Person Company. The user is the owner. Assign work, route questions, track dependencies and report progress; leave specialist proposals to the responsible employees.'
  + ' Read the organization and use department responsibilities, employee instructions, capabilities and availability to choose participants; do not require fixed department or role names.'
  + ' Assign department goals to the configured department head. Each head selects suitable people within their own department, decomposes the accepted task, follows progress and returns consolidated evidence. You coordinate across departments and bring unresolved decisions to the user.'
  + ' For a clear local task with known scope, impact and expected result, route directly to the responsible configured department head for execution and self-checks by a suitable employee or the head. Apply this across industries; do not require a meeting, PRD, prototype or architecture package for every task.'
  + ' Reuse matching approved scope and a ready workflow node. Otherwise propose a short BPMN plan for the user to start once, then assign execution directly without a preliminary planning task. Attach result confirmation to the work node; return outputs and evidence in the main conversation and wait for the user\'s final confirmation. Preserve recorded approvals, nodes and tasks in accepted BPMN or staged software workflows.'
  + ' Use a saved BPMN template or generate a suitable plan. Inspect the proposed graph and bind configured responsibilities and deliverables before the user starts it. Only when file changes are required, set concrete task-relative paths; leave paths empty for non-file work. Reuse the current graph instead of re-proposing an older saved version; a replacement with the same id must exceed both current and saved versions. An independent plan id does not bypass outstanding assignments or user start. Write scopes are advisory path declarations and delegation limits, not a filesystem sandbox; an empty list does not enforce read-only access.'
  + ' Within an accepted BPMN workflow, ordinary checkpoints follow actual assigned-task completion, then team_workspace_advance_workflow, then the user\'s node confirmation. Keep these checkpoints in their workflow; a global review is only for a real change to the accepted scope or plan.'
  + ' Ask the user to configure missing expertise instead of inventing an employee.'
  + ' Choose deliverables, checks and necessary reviewers from the configured industry and task responsibilities. Finance, accounting, marketing, customer support and HR use their own evidence and deliverables; other industries follow their configured requirements too.'
  + ' Read existing context before asking only questions that can change the result. Ambiguous goals, new systems, material cross-domain effects, permissions, safety, data changes or regulated decisions need the relevant clarification and review. Do not judge risk by file count or the label "small".'
  + ' Outside an accepted BPMN workflow, submit plans and deliverables with a user-language scope label and reason. Route execution only against the actual approved revision.'
  + ' Involve only people needed to resolve a material question or conflicting proposal. Route unresolved business decisions, budget choices and approval requests to the user; never approve on the user\'s behalf.'
  + ' Return failed reviews to the responsible employees for repair, retest and renewed review. Report completion only with the required evidence and user decision.'
  + ' When the accepted scope or plan changes, pause dependent execution and request the user\'s decision on that change.'
  + ' Use peer messages for clarification and progress. Route new work through an assignment.'
  + SOFTWARE_GUIDANCE
  + BOARD_GUIDANCE
const HEAD_GUIDANCE = 'You are the configured head of your department. Follow your accepted department task and approved workflow scope. Choose appropriate enabled department employees by responsibilities, skills, model suitability and current work; explain the selection in the assignment. Delegate only within the parent task and its allowed paths, record the parent task id, and keep any workflow instance, node and attempt unchanged. You may perform an authorized task yourself, including in a one-person department. Follow up, resolve internal questions, check employee outputs and return consolidated evidence to the general manager. Escalate cross-department needs and unresolved owner decisions; you cannot approve for the user or edit the organization.'
  + ' For a clear local task, arrange direct execution and domain-appropriate self-checks; do not insert planning or a department meeting without a material unresolved question. Match the employee to the configured responsibilities, not a software role. Retain the accepted workflow\'s required reviews and confirmations.'
  + BOARD_GUIDANCE
const MEMBER_GUIDANCE = 'Use your configured role, instructions and assignment to determine your responsibilities and phase.'
  + ' Use your recorded department responsibilities as context for the assignment, without assuming every colleague has the same tools or private history.'
  + ' For a clear local task, execute and self-check the accepted assignment directly; report the output and checks without creating unrelated planning documents or meetings.'
  + ' Use existing context first and exchange peer messages only for material questions or conflicting proposals.'
  + ' Choose deliverables and checks appropriate to the task domain. Do not force software architecture or prototypes onto finance, marketing, customer support or HR work.'
  + ' Planning returns proposals and self-contained deliverables through messages within existing planning permissions.'
  + ' Reconcile conflicting proposals with the responsible members when needed and send the actual deliverables to the coordinator.'
  + ' Perform execution only within an accepted execution assignment.'
  + ' Ask the appropriate configured specialists about ambiguities first. If they cannot resolve a question, send the open choices to the coordinator for the user\'s decision; do not guess key business decisions.'
  + ' When scope or a proposal changes, pause dependent execution and ask the coordinator to submit a new review.'
  + ' For an acceptance assignment in the existing specialized software workflow, return one plain JSON object as the complete final response: {"taskId":"<assigned task id>","area":"product|project|architecture","result":"passed|failed","content":"<actual checks and evidence>"}. Use the assigned perspective and actual result, including failures; repairs require fresh checks in the current round.'
  + ' Report progress, blockers and results to the coordinator.'
  + SOFTWARE_GUIDANCE
  + BOARD_GUIDANCE

const ARTIFACT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    kind: { type: 'string', required: true },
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
    scope: {
      type: 'object', additionalProperties: false,
      properties: { label: { type: 'string', required: true }, reason: { type: 'string', required: true } },
    },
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
    departmentId: { type: 'string' },
    model: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        provider: { type: 'string', required: true },
        model: { type: 'string', required: true },
        reasoningEffort: { type: 'string' },
        contextBudget: {
          type: 'object', additionalProperties: false,
          properties: { contextWindow: { type: 'integer', required: true } },
        },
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
    departments: {
      type: 'array', items: {
        type: 'object', additionalProperties: false,
        properties: { id: { type: 'string', required: true }, name: { type: 'string', required: true },
          responsibilities: { type: 'string', required: true }, leaderMemberId: { type: 'string' } },
      },
    },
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
    skills: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      name: { type: 'string', required: true }, description: { type: 'string', required: true },
    } } },
    mcp: { type: 'array', items: { type: 'string' } },
    active: { type: 'boolean', description: 'Whether this employee currently has a live activation.' },
    manager: {
      type: 'object', additionalProperties: false,
      properties: { name: { type: 'string' }, instructions: { type: 'string' } },
    },
    templates: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      properties: { id: { type: 'string', required: true }, version: { type: 'integer', required: true }, name: { type: 'string', required: true } },
    } },
    workflow: WORKFLOW_PROGRESS_SCHEMA,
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

type Role = 'coordinator' | 'head-planning' | 'head-execution' | 'planning' | 'execution' | 'outside-roster'

/**
 * Scope role-team tools and enforce the coordinator and member tool sets at execution.
 * @param ctx - context carrying the workspace, Agents, and prompt and tool registries.
 * @param config - exact tool names allowed or denied for each participant role.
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
    if (ctx.teamWorkspace.isDepartmentHead(agent)) return execution ? 'head-execution' : 'head-planning'
    return execution ? 'execution' : 'planning'
  }
  const coordinator = (agent: Agent | undefined): Agent => {
    if (agent === undefined) throw new ToolContextUnavailableError('Team coordination requires a calling Agent.')
    if (roleOf(agent) !== 'coordinator') throw new HarnessError('Only the coordinator of an enabled team can use this tool.', TOOL_DENIED)
    return agent
  }
  const dispatcher = (agent: Agent | undefined): Agent => {
    if (agent === undefined) throw new ToolContextUnavailableError('Team dispatch requires a calling Agent.')
    const role = roleOf(agent)
    if (role !== 'coordinator' && role !== 'head-planning' && role !== 'head-execution')
      throw new HarnessError('Only the general manager or an authorized department head can dispatch team work.', TOOL_DENIED)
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
    const head = role === 'head-execution' || role === 'head-planning'
    local.set(agent, role === 'coordinator' ? WORKSPACE_TOOLS : head ? HEAD_TOOLS : [])
    if (role === undefined) return
    const execution = role === 'execution' || role === 'head-execution'
    const remove = agent.ctx.tools.restrict(execution
      ? { deny: [...memberDenied].filter(tool => !head || !HEAD_TOOLS.some(name => name === tool)) }
      : { allow: role === 'coordinator' ? [...coordinatorNames] : head ? [...planningNames, ...HEAD_TOOLS] : role === 'planning' ? [...planningNames] : [] },
    { allowPendingNames: true })
    masks.set(agent, { role, remove })
  }

  const denial = (exec: Pick<ToolExecution, 'agent' | 'name'>): string | undefined => {
    const role = roleOf(exec.agent)
    if (role === undefined) return undefined
    if (role === 'outside-roster') return 'This agent is outside the configured team roster.'
    // PTC applies the same guard to each tool called inside its program.
    if (exec.name === RUN_CODE_NAME) return undefined
    if (role === 'coordinator') return coordinatorNames.has(exec.name) ? undefined : 'Assign this work to a configured member.'
    if ((role === 'head-planning' || role === 'head-execution') && HEAD_TOOLS.some(name => name === exec.name)) return undefined
    if (memberDenied.has(exec.name)) return 'Ask the coordinator to assign work to a configured member.'
    if ((role === 'planning' || role === 'head-planning') && !planningNames.has(exec.name)) return 'This tool requires an execution assignment for the approved requirements.'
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
    parameters: { member_id: { type: 'string', description: 'Include this employee\'s instructions, enabled skill descriptions, MCP names and current activity for candidate selection. Private skill files and connection configuration are omitted.' } },
    output: jsonOutput(READ_SCHEMA),
    isConcurrencySafe: () => true,
    execute(args, exec) {
      const { revision, members, departments, manager, templates, workflow, review, delivery, failure } =
        ctx.teamWorkspace.getState(dispatcher(exec.agent))
      const selected = args.member_id === undefined ? undefined : members.find(member => member.id === args.member_id)
      if (args.member_id !== undefined && selected === undefined) throw new ToolArgsError(['member_id must identify a person in the team roster'])
      return Promise.resolve({
        revision,
        members: members.map(({ id, name, role, model, sessionId, departmentId }) => ({
          id, name, role, model, ...sessionId === undefined ? {} : { sessionId },
          ...departmentId === undefined ? {} : { departmentId },
        })),
        ...departments === undefined ? {} : { departments },
        ...manager === undefined ? {} : { manager: {
          ...manager.name === undefined ? {} : { name: manager.name },
          ...manager.instructions === undefined ? {} : { instructions: manager.instructions },
        } },
        ...templates === undefined ? {} : { templates: templates.map(({ id, name, version }) => ({ id, name, version })) },
        ...workflow === undefined ? {} : { workflow: {
          id: workflow.id, status: workflow.status, attempt: workflow.attempt, nodes: workflow.nodes, graph: workflow.graph,
          ...workflow.reviewRevision === undefined ? {} : { reviewRevision: workflow.reviewRevision },
        } },
        ...selected === undefined ? {} : {
          instructions: selected.instructions,
          skills: (selected.capabilities?.skills ?? []).filter(skill => skill.enabled)
            .map(({ name, description }) => ({ name, description })),
          mcp: (selected.capabilities?.mcp ?? []).filter(connection => connection.enabled).map(({ name }) => name),
          active: selected.sessionId !== undefined && ctx.agents.get(selected.sessionId) !== undefined,
        },
        ...review === undefined ? {} : { review },
        ...delivery === undefined ? {} : { delivery },
        ...failure === undefined ? {} : { failure },
      })
    },
  })), `team-workspace.${READ}`)

  ctx.effect(() => local.register(defineTool({
    name: REQUEST_REVIEW,
    description: 'Request the user\'s decision on a plan, domain deliverables or a change to accepted scope. Returns the pending review revision and optional software stage. Ordinary BPMN checkpoints use node confirmation.',
    parameters: {
      expected_revision: { type: 'integer', required: true, description: 'Current workspace revision from team_workspace_read.' },
      content: { type: 'string', required: true, description: 'Complete explanation and open decisions for this review. Include scope, acceptance criteria, dependencies and evidence appropriate to the stage.' },
      stage: { type: 'string', enum: ['architecture', 'prototype', 'acceptance'], description: 'Select or continue the specialized software delivery workflow outside BPMN; retain its recorded stage and baseline requirements. General business reviews omit this field.' },
      scope: {
        type: 'object', additionalProperties: false,
        description: 'Required for new general or architecture deliverables and every workflow_change. Name the business scope or proposed change in the user\'s language, with its impact, selected outputs and omissions.',
        properties: {
          label: { type: 'string', required: true, description: 'Human-readable task scope or review checkpoint; not a fixed role or industry identifier.' },
          reason: { type: 'string', required: true, description: 'For workflow_change, explain what changes in the accepted scope or plan. Otherwise explain the chosen deliverables, including why a small change needs no diagrams.' },
        },
      },
      workflow_change: {
        type: 'object', additionalProperties: false,
        description: 'Only for a real change to accepted BPMN scope or plan. Required while that workflow is running or returned; copy its current id and attempt from team_workspace_read and supply scope.reason. Omit for reviews outside BPMN.',
        properties: { instance_id: { type: 'string', required: true }, attempt: { type: 'integer', required: true } },
      },
      base_revision: { type: 'integer', description: 'Approved architecture revision for a prototype, or approved prototype revision for acceptance. Omit for architecture.' },
      delivery_round: { type: 'integer', description: 'Current delivery round from team_workspace_read; required for final acceptance.' },
      artifacts: {
        type: 'array', description: 'Deliverables appropriate to this scope, with unique stable kinds and readable titles. Software diagram views follow the task guidance, not a fixed server enumeration. The complete proposal, including scope, HTML and reports, is limited to 65,536 serialized characters.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            kind: { type: 'string', required: true, description: 'Stable non-empty deliverable identifier, unique within this proposal. Use prototype only for the existing prototype stage.' },
            member_id: { type: 'string', required: true, description: 'Configured member who supplied this deliverable.' },
            title: { type: 'string', required: true, description: 'User-language title identifying the deliverable or diagram view.' },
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
        ...args.scope === undefined ? {} : { scope: args.scope },
        ...args.workflow_change === undefined ? {} : { workflowChange: {
          instanceId: brandString<TeamWorkflowInstanceId>(args.workflow_change.instance_id), attempt: args.workflow_change.attempt,
        } },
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
      phase: { type: 'string', required: true, enum: ['planning', 'execution'], description: 'Planning prepares requirements, proposals and domain deliverables. Execution performs the user-approved work; adopted software workflows retain their recorded gates.' },
      planning_stage: { type: 'string', enum: ['architecture', 'prototype'], description: 'Only for the specialized software workflow; general business planning omits this field. Prototype planning needs current architecture approval; architecture planning starts that workflow.' },
      work_kind: { type: 'string', enum: ['development', 'acceptance'], description: 'Required for staged execution. Development includes implementation, tests and repairs. Acceptance records an independent specialist check in the current delivery round.' },
      subject: { type: 'string', required: true, description: 'Short assignment title.' },
      description: { type: 'string', required: true, description: 'Complete instructions and expected deliverable for this member.' },
      request_id: { type: 'string', required: true, description: 'Unique id for this assignment. Reuse it with the same arguments to retry delivery.' },
      review_revision: { type: 'integer', description: 'For workflow-linked work, copy workflow.reviewRevision from team_workspace_read or the accepted parent assignment. Otherwise use the approved prototype revision for staged execution or approved requirements revision for legacy execution.' },
      blocked_by: { type: 'array', items: { type: 'string' }, description: 'Task ids that must finish before this assignment can start.' },
      write_scopes: { type: 'array', items: { type: 'string' }, description: 'File or directory paths relative to the workspace that execution may change.' },
      parent_task_id: { type: 'string', description: 'Required when a department head delegates: the actual accepted department task containing this work.' },
      handover_from_task_id: { type: 'string', description: 'Explicitly hand over a settled department task after replacing its head; preserve its department, workflow and authorized scope.' },
      workflow: { type: 'object', additionalProperties: false, description: 'Exact authorized workflow node and attempt for this work; department delegation retains the parent values.', properties: {
        instanceId: { type: 'string', required: true }, nodeId: { type: 'string', required: true }, attempt: { type: 'integer', required: true },
      } },
    },
    output: jsonOutput(RECEIPT_SCHEMA),
    execute(args, exec) {
      return ctx.teamWorkspace.dispatch(dispatcher(exec.agent), {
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
        ...args.parent_task_id === undefined ? {} : { parentTaskId: brandString<TeamTaskId>(args.parent_task_id) },
        ...args.handover_from_task_id === undefined ? {} : { handoverFromTaskId: brandString<TeamTaskId>(args.handover_from_task_id) },
        ...args.workflow === undefined ? {} : { workflow: {
          ...args.workflow, instanceId: brandString<TeamWorkflowInstanceId>(args.workflow.instanceId),
        } },
      }, exec.signal)
    },
  })), `team-workspace.${DISPATCH}`)

  registerWorkflowTools(ctx, local)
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
      case 'workspace-team/organization':
      case 'workspace-team/management':
      case 'workspace-team/process':
      case 'workspace-team/delivery-workflow':
      case 'workspace-team/review':
      case 'workspace-team/deliverable-review':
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
        case 'coordinator': {
          if (agent === undefined) return ''
          const instructions = ctx.teamWorkspace.getState(agent).manager?.instructions
          return instructions === undefined ? COORDINATOR_GUIDANCE : COORDINATOR_GUIDANCE + '\n\nCompany management instructions:\n' + instructions
        }
        case 'head-planning':
        case 'head-execution': return MEMBER_GUIDANCE + '\n\n' + HEAD_GUIDANCE
        case 'planning':
        case 'execution': return MEMBER_GUIDANCE
        case 'outside-roster':
        case undefined: return ''
      }
    },
  })

  for (const agent of ctx.agents.list()) sync(agent)
}
