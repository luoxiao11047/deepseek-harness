/** Workflow proposal and evidence tools; human approvals are Remote-only. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  TeamDepartmentId, TeamWorkflowGraph, TeamWorkflowInstance, TeamWorkflowInstanceId, TeamWorkspaceView,
} from '@deepseek-ai/dsh-team-workspace/types'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'

/** Manager-only workflow actions, excluding all human approval methods. */
export const WORKFLOW_TOOLS = ['team_workspace_propose_workflow', 'team_workspace_advance_workflow'] as const

/** Compact workflow progress returned by model-facing operations. */
export const WORKFLOW_PROGRESS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    status: { type: 'string', enum: ['proposed', 'running', 'returned', 'completed'], required: true },
    attempt: { type: 'integer', required: true },
    reviewRevision: { type: 'integer', description: 'Approved revision to copy into review_revision for workflow-linked assignments.' },
    graph: {
      type: 'object', additionalProperties: false,
      properties: {
        nodes: { type: 'array', required: true, items: {
          type: 'object', additionalProperties: false,
          properties: {
            id: { type: 'string', required: true }, name: { type: 'string', required: true },
            kind: { type: 'string', enum: ['start', 'end', 'agent', 'approval', 'exclusive', 'parallelSplit', 'parallelJoin'], required: true },
            departmentId: { type: 'string' }, responsibilities: { type: 'string' },
            reviewRequired: { type: 'boolean' },
            deliverables: { type: 'array', items: { type: 'string' } }, completionCriteria: { type: 'string' },
            writeScopes: { type: 'array', items: { type: 'string' } },
          },
        } },
        edges: { type: 'array', required: true, items: {
          type: 'object', additionalProperties: false,
          properties: {
            id: { type: 'string', required: true }, from: { type: 'string', required: true }, to: { type: 'string', required: true },
            condition: { type: 'object', additionalProperties: false, properties: {
              field: { type: 'string', required: true }, equals: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }], required: true },
            } },
          },
        } },
      },
    },
    nodes: { type: 'array', required: true, items: {
      type: 'object', additionalProperties: false,
      properties: {
        nodeId: { type: 'string', required: true },
        status: { type: 'string', enum: ['waiting', 'ready', 'completed', 'skipped'], required: true },
        selectedEdgeId: { type: 'string' },
        assignmentAttempt: { type: 'integer', description: 'Original assignment attempt retained for an unaffected node; advance it from its existing task instead of dispatching it again.' },
        evidence: { type: 'string' },
        reviewTasks: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
          taskId: { type: 'string', required: true }, revision: { type: 'integer', required: true },
        } } },
      },
    } },
  },
} as const

const RESULT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    revision: { type: 'integer', required: true },
    workflow: WORKFLOW_PROGRESS_SCHEMA,
  },
} as const

const GRAPH_NODE = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    name: { type: 'string', required: true },
    kind: { type: 'string', enum: ['start', 'end', 'agent', 'approval', 'exclusive', 'parallelSplit', 'parallelJoin'], required: true },
    department_id: { type: 'string', description: 'Configured department whose head receives this agent task.' },
    responsibilities: { type: 'string', description: 'Responsibilities and expertise required for this node.' },
    deliverables: { type: 'array', items: { type: 'string' }, description: 'Named outputs the user can inspect.' },
    completion_criteria: { type: 'string', description: 'Evidence and acceptance conditions required to finish the node.' },
    review_required: { type: 'boolean', description: 'Pause after this work node produces evidence and return a confirmation card in the main conversation. Prefer this over a separate approval node in new workflows; only the user can confirm completion.' },
    write_scopes: { type: 'array', items: { type: 'string' }, description: 'Workspace-relative paths the user authorizes this node to change; omitted means no declared writes.' },
  },
} as const

const GRAPH_EDGE = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true }, from: { type: 'string', required: true }, to: { type: 'string', required: true },
    condition: {
      type: 'object', additionalProperties: false,
      properties: {
        field: { type: 'string', required: true },
        equals: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }], required: true },
      },
      description: 'Compare a recorded workflow variable with a literal. No scripts or expression code.',
    },
  },
} as const

/** Require an actual calling Agent; the workspace service verifies its authority. */
const caller = (agent: Agent | undefined): Agent => {
  if (agent === undefined) throw new ToolContextUnavailableError('Workflow management requires a calling Agent.')
  return agent
}

type WorkflowToolResult = {
  revision: number
  workflow?: Pick<TeamWorkflowInstance, 'id' | 'status' | 'attempt' | 'nodes' | 'reviewRevision'>
}

/**
 * Register manager workflow actions in the team-owned registry.
 * @param ctx - Workspace service and effect owner.
 * @param registry - Team tool registry included by the policy plugin.
 */
export const registerWorkflowTools = (ctx: Context, registry: AgentToolRegistry): void => {
  const output = {
    schema: RESULT_SCHEMA,
    render: (_args: unknown, value: WorkflowToolResult): [{ type: 'text'; text: string }] => [
      { type: 'text', text: JSON.stringify(value) },
    ],
  }
  ctx.effect(() => registry.register(defineTool({
    name: WORKFLOW_TOOLS[0],
    description: 'Propose a saved BPMN template or generate an editable company workflow. Returns a pending plan for the user to inspect and start; this action does not authorize execution.',
    parameters: {
      expected_revision: { type: 'integer', required: true, description: 'Current workspace revision from team_workspace_read.' },
      template_id: { type: 'string', description: 'Use an existing template id from the company directory; pair with template_version and omit the new-plan fields.' },
      template_version: { type: 'integer', description: 'Exact saved template version.' },
      id: { type: 'string', description: 'Stable identity for a new generated plan; pair with version, name, nodes and edges.' },
      version: { type: 'integer', description: 'Positive version of the newly generated plan.' },
      name: { type: 'string', description: 'User-language plan title.' },
      nodes: { type: 'array', items: GRAPH_NODE, description: 'Plan nodes with departments, responsibilities, outputs and human checkpoints. Use configured duties rather than fixed employee names.' },
      edges: { type: 'array', items: GRAPH_EDGE, description: 'Explicit transitions and structured conditions. Parallel work must have an explicit join.' },
    },
    output,
    async execute(args, exec) {
      const agent = caller(exec.agent)
      let view: TeamWorkspaceView
      if (args.template_id !== undefined) {
        if (args.template_version === undefined || args.id !== undefined || args.version !== undefined ||
          args.name !== undefined || args.nodes !== undefined || args.edges !== undefined)
          throw new ToolArgsError(['Select an exact saved template version or supply a new graph.'])
        const template = ctx.teamWorkspace.getState(agent).templates?.find(item =>
          item.id === args.template_id && item.version === args.template_version)
        if (template === undefined) throw new ToolArgsError(['Template id and version must identify a saved company template.'])
        view = await ctx.teamWorkspace.proposeWorkflow(agent, { expectedRevision: args.expected_revision, template }, exec.signal)
      } else {
        if (args.template_version !== undefined || args.id === undefined || args.version === undefined ||
          args.name === undefined || args.nodes === undefined || args.edges === undefined)
          throw new ToolArgsError(['A new workflow requires id, version, name, nodes and edges.'])
        const graph: TeamWorkflowGraph = {
          nodes: args.nodes.map(({ department_id, completion_criteria, write_scopes, review_required, ...node }) => ({
            ...node,
            ...department_id === undefined ? {} : { departmentId: brandString<TeamDepartmentId>(department_id) },
            ...completion_criteria === undefined ? {} : { completionCriteria: completion_criteria },
            ...write_scopes === undefined ? {} : { writeScopes: write_scopes },
            ...review_required === undefined ? {} : { reviewRequired: review_required },
          })),
          edges: args.edges,
        }
        view = await ctx.teamWorkspace.proposeWorkflow(agent, {
          expectedRevision: args.expected_revision, id: args.id, version: args.version, name: args.name, graph,
        }, exec.signal)
      }
      const workflow = view.workflow
      return { revision: view.revision, ...workflow === undefined ? {} : { workflow: {
        id: workflow.id, status: workflow.status, attempt: workflow.attempt, nodes: workflow.nodes,
        ...workflow.reviewRevision === undefined ? {} : { reviewRevision: workflow.reviewRevision },
      } } }
    },
  })), 'team-workspace: workflow proposals')
  ctx.effect(() => registry.register(defineTool({
    name: WORKFLOW_TOOLS[1],
    description: 'Advance the accepted workflow from completed assigned work and recorded evidence. Returns node progress; human approval nodes remain waiting for the user.',
    parameters: {
      expected_revision: { type: 'integer', required: true },
      instance_id: { type: 'string', required: true },
      attempt: { type: 'integer', required: true, description: 'Exact current attempt from team_workspace_read; old attempts cannot advance new work.' },
      data: { type: 'array', description: 'Named, evidence-supported workflow facts for structured conditions.', items: {
        type: 'object', additionalProperties: false,
        properties: {
          field: { type: 'string', required: true },
          value: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }], required: true },
        },
      } },
    },
    output,
    async execute(args, exec) {
      const fields = args.data?.map(row => row.field)
      if (fields !== undefined && new Set(fields).size !== fields.length) throw new ToolArgsError(['Workflow data fields must be unique.'])
      const view = await ctx.teamWorkspace.advanceWorkflow(caller(exec.agent), {
        expectedRevision: args.expected_revision, instanceId: brandString<TeamWorkflowInstanceId>(args.instance_id), attempt: args.attempt,
        ...args.data === undefined ? {} : { data: Object.fromEntries(args.data.map(({ field, value }) => [field, value])) },
      }, exec.signal)
      const workflow = view.workflow
      return { revision: view.revision, ...workflow === undefined ? {} : { workflow: {
        id: workflow.id, status: workflow.status, attempt: workflow.attempt, nodes: workflow.nodes,
        ...workflow.reviewRevision === undefined ? {} : { reviewRevision: workflow.reviewRevision },
      } } }
    },
  })), 'team-workspace: workflow progression')
}
