import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import AgentTeam from '@deepseek-ai/dsh-agent-team'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolCallId, UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionQueryEngine from '@deepseek-ai/dsh-session-query'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import Subagent from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import TeamWorkspace from '@deepseek-ai/dsh-team-workspace'
import type { TeamDepartmentId, TeamMemberId } from '@deepseek-ai/dsh-team-workspace/types'
import * as SubagentControls from '@deepseek-ai/dsh-tool-subagent-control'
import { defineContentToolFixture, executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { isJsonSchemaRecord } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import * as TeamWorkspaceTools from '../src/index.ts'

class TestSessionQuery extends SessionQueryEngine {
  override searchSessions(): Promise<never> {
    return Promise.reject(new Error('session search is outside this fixture'))
  }

  override searchEvents(): Promise<never> {
    return Promise.reject(new Error('event search is outside this fixture'))
  }
}

class TeamModelAdapter extends MockAdapter {
  override listModels(provider: string) {
    return Promise.resolve(['lead', 'research', 'review'].map(model => ({ provider, id: model, name: model })))
  }
}

const coordinatorId = brandString<SessionId>('coordinator')
const memberId = brandString<TeamMemberId>('researcher')
const reviewerId = brandString<TeamMemberId>('reviewer')
const signal = new AbortController().signal
const roots = new Map<Context, string>()

afterEach(async () => {
  for (const [ctx, root] of roots) {
    try {
      await ctx.fiber.dispose()
    } finally {
      rmSync(root, { recursive: true, force: true })
      roots.delete(ctx)
    }
  }
})

async function setup(script: ConstructorParameters<typeof MockAdapter>[0] = ['hang'], policy: Partial<TeamWorkspaceTools.Config> = {}) {
  const ctx = new Context()
  const root = mkdtempSync(join(tmpdir(), 'dsh-role-team-tools-'))
  roots.set(ctx, root)
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(root, 'domains') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(JsonlSessionPersistence, { root })
  await ctx.plugin(TestSessionQuery)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(Subagent)
  await ctx.plugin(Spawn, { providerName: 'spawn' })
  await ctx.plugin(AgentTeam)
  await ctx.plugin(TeamWorkspace, { provider: 'spawn' })
  const adapter = new TeamModelAdapter(script)
  ctx.llm.registerAdapter(['mock'], adapter)
  const coordinator = await ctx.agentLoop.create(coordinatorId, { provider: 'mock', model: 'lead' })
  const domainTool = (name: string) => defineContentToolFixture({
    name,
    description: 'Return distinctive fixture output.',
    parameters: {},
    execute: () => Promise.resolve([{ type: 'text', text: 'domain tool ran' }]),
  })
  ctx.tools.register(domainTool('read_fixture'))
  ctx.tools.register(domainTool('write_fixture'))
  ctx.tools.register(domainTool('workflow'))
  coordinator.ctx.tools.register(domainTool('scoped_write_fixture'))
  await ctx.plugin(SubagentControls)
  const fiber = await ctx.plugin(TeamWorkspaceTools, {
    coordinatorTools: ['send_message'],
    planningTools: ['read_fixture'],
    memberDeniedTools: ['workflow'],
    ...policy,
  })
  await ctx.teamWorkspace.configure(coordinator, {
    expectedRevision: 0,
    enabled: true,
    members: [
      { id: memberId, name: 'Jules', role: 'Field research', instructions: 'Interview customers.', model: { provider: 'mock', model: 'research' } },
      { id: reviewerId, name: 'Samira', role: 'Research review', instructions: 'Review interview scope.', model: { provider: 'mock', model: 'review' } },
    ],
  })
  let calls = 0
  const call = (name: string, args: Record<string, unknown> = {}, agent: Agent = coordinator) =>
    executeModelToolFixture(ctx, { name, arguments: args, callId: brandString<ToolCallId>(`call-${++calls}`), signal, agent })
  return { ctx, coordinator, fiber, call, adapter }
}

function runningMember(ctx: Context, coordinator: Agent, id: TeamMemberId): Agent {
  const sessionId = ctx.teamWorkspace.getState(coordinator).members.find(member => member.id === id)?.sessionId
  const agent = sessionId === undefined ? undefined : ctx.agents.get(sessionId)
  if (agent === undefined) throw new Error('accepted assignment did not start its configured member')
  return agent
}

const planning = {
  member_id: memberId,
  phase: 'planning',
  subject: 'Customer interviews',
  description: 'Summarize interview topics for review.',
  request_id: 'interview-1',
}

describe('role team tools', () => {
  it('uses explicitly allowed plugin tools installed after the team is configured', async () => {
    const { ctx, coordinator, call } = await setup(['hang'], {
      coordinatorTools: ['send_message', 'memory_read'],
      planningTools: ['read_fixture', 'memory_remember', 'memory_delete'],
      memberDeniedTools: ['workflow', 'memory_delete'],
    })
    expect(ctx.tools.get('write_fixture', coordinator)).toBeUndefined()
    await call('team_workspace_dispatch', planning)
    const child = runningMember(ctx, coordinator, memberId)
    let calls = 0
    const register = (name: string) => ctx.tools.register(defineContentToolFixture({
      name, description: 'Use the configured memory service.', parameters: {},
      execute: async () => {
        calls++
        return [{ type: 'text', text: name }]
      },
    }))
    expect((await call('memory_read')).isError).toBe(true)
    expect(calls).toBe(0)
    let remove = register('memory_read')
    expect((await call('memory_read')).isError).toBe(false)
    expect((await call('memory_read', {}, child)).isError).toBe(false)
    expect(calls).toBe(2)
    remove()
    expect((await call('memory_read', {}, child)).isError).toBe(true)
    expect(calls).toBe(2)
    remove = register('memory_read')
    expect((await call('memory_read', {}, child)).isError).toBe(false)
    expect(calls).toBe(3)
    remove()
    register('memory_remember')
    register('memory_delete')
    register('memory_unapproved')
    expect(ctx.tools.getAll(coordinator).map(tool => tool.name)).not.toContain('memory_unapproved')
    expect(ctx.tools.getAll(child).map(tool => tool.name)).not.toContain('memory_unapproved')
    expect((await call('memory_remember')).isError).toBe(true)
    expect((await call('memory_remember', {}, child)).isError).toBe(false)
    expect((await call('memory_delete', {}, child)).isError).toBe(true)
    expect((await call('memory_unapproved')).isError).toBe(true)
    expect((await call('memory_unapproved', {}, child)).isError).toBe(true)
    expect(calls).toBe(4)
  })

  it('offers workflow proposals and evidence progression without human approval tools', async () => {
    const { ctx, coordinator } = await setup()
    const names = ctx.tools.getAll(coordinator).map(tool => tool.name)
    expect(names).toContain('team_workspace_propose_workflow')
    expect(names).toContain('team_workspace_advance_workflow')
    expect(names).not.toContain('team_workspace_start_workflow')
    expect(names).not.toContain('team_workspace_decide_node')
  })

  it('proposes confirmation on a work node without a separate approval activity', async () => {
    const { call, ctx, coordinator } = await setup()
    const result = await call('team_workspace_propose_workflow', {
      expected_revision: ctx.teamWorkspace.getState(coordinator).revision, id: 'work_review', version: 1, name: 'Work review',
      nodes: [
        { id: 'Start', name: 'Start', kind: 'start' },
        { id: 'Research', name: 'Research', kind: 'agent', review_required: true },
        { id: 'End', name: 'End', kind: 'end' },
      ],
      edges: [{ id: 'BeginResearch', from: 'Start', to: 'Research' }, { id: 'FinishResearch', from: 'Research', to: 'End' }],
    })
    expect(result.isError).toBe(false)
    const workflow = ctx.teamWorkspace.getState(coordinator).workflow
    expect(workflow?.graph.nodes).toMatchObject([
      { id: 'Start', kind: 'start' }, { id: 'Research', kind: 'agent', reviewRequired: true }, { id: 'End', kind: 'end' },
    ])
    expect(workflow?.template.xml).not.toContain('userTask')
  })

  it('returns skill summaries for candidate selection without exposing private skill files', async () => {
    const { call, ctx, coordinator } = await setup()
    const before = ctx.teamWorkspace.getState(coordinator)
    await ctx.teamWorkspace.configure(coordinator, { expectedRevision: before.revision, enabled: true,
      members: before.members.map(member => member.id === memberId ? { ...member, capabilities: {
        skills: [{ name: 'interview-guide', description: 'Research customer needs.', enabled: true, files: {
          'SKILL.md': Buffer.from('---\nname: interview-guide\ndescription: Research customer needs.\n---\nAsk focused questions.\n').toString('base64'),
        } }], mcp: [],
      } } : member),
    })
    const result = await call('team_workspace_read', { member_id: memberId })
    expect(result).toMatchObject({ isError: false, value: {
      skills: [{ name: 'interview-guide', description: 'Research customer needs.' }], mcp: [], active: false,
    } })
    expect(JSON.stringify(result.value)).not.toContain('SKILL.md')
    expect(JSON.stringify(result.value)).not.toContain('files')
  })

  it('records manager guidance and keeps generated workflow approvals waiting for the user', async () => {
    const { call, ctx, coordinator, adapter } = await setup([textResponse('I will coordinate the departments.')])
    const before = ctx.teamWorkspace.getState(coordinator)
    const instructions = 'Ask the owner before changing the quarterly spending limit.'
    await ctx.teamWorkspace.configure(coordinator, { expectedRevision: before.revision, enabled: true,
      members: before.members, manager: { name: 'Operations manager', instructions },
    })
    coordinator.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Plan the review.' }] }))
    await coordinator.whenIdle()
    const system = adapter.requests[0]?.messages.find(message => message.role === 'system')
    expect(system?.content.filter(block => block.type === 'text').map(block => block.text).join('\n')).toContain(instructions)
    const pending = await call('team_workspace_propose_workflow', {
      expected_revision: ctx.teamWorkspace.getState(coordinator).revision, id: 'quarterly-review', version: 1, name: 'Quarterly review',
      nodes: [
        { id: 'start', name: 'Start', kind: 'start' },
        { id: 'owner_review', name: 'Owner review', kind: 'approval', completion_criteria: 'The owner confirms the budget.' },
        { id: 'end', name: 'End', kind: 'end' },
      ],
      edges: [{ id: 'to_review', from: 'start', to: 'owner_review' }, { id: 'to_end', from: 'owner_review', to: 'end' }],
    })
    expect(pending).toMatchObject({ isError: false, value: { workflow: { status: 'proposed', attempt: 1 } } })
    const proposed = ctx.teamWorkspace.getState(coordinator)
    if (!proposed.workflow) throw new Error('Generated plan was not recorded')
    expect(proposed.workflow.template.xml).toContain('userTask')
    const started = await ctx.teamWorkspace.startWorkflow(coordinator, {
      expectedRevision: proposed.revision, instanceId: proposed.workflow.id,
    })
    const advanced = await call('team_workspace_advance_workflow', {
      expected_revision: started.revision, instance_id: proposed.workflow.id, attempt: 1,
    })
    expect(advanced).toMatchObject({ isError: false, value: { workflow: { status: 'running', nodes: [
      { nodeId: 'start', status: 'completed' }, { nodeId: 'owner_review', status: 'ready' }, { nodeId: 'end', status: 'waiting' },
    ] } } })
    const directory = await call('team_workspace_read')
    expect(directory.value).toMatchObject({ manager: { name: 'Operations manager', instructions }, workflow: {
      graph: { nodes: [{ id: 'start' }, { id: 'owner_review', completionCriteria: 'The owner confirms the budget.' }, { id: 'end' }] },
    } })
  })

  it('routes planning through the department head while ordinary employees cannot dispatch', async () => {
    const { call, ctx, coordinator, adapter } = await setup(['hang', 'hang'])
    const departmentId = brandString<TeamDepartmentId>('research')
    const before = ctx.teamWorkspace.getState(coordinator)
    await ctx.teamWorkspace.configure(coordinator, { expectedRevision: before.revision, enabled: true,
      manager: { name: 'General manager', instructions: 'Escalate unresolved budget decisions to the owner.' },
      departments: [{ id: departmentId, name: 'Research', responsibilities: 'Research customer needs.', leaderMemberId: memberId }],
      members: before.members.map(member => ({ ...member, departmentId })),
    })
    expect((await call('team_workspace_dispatch', { ...planning, member_id: reviewerId, request_id: 'skip-head' })).isError).toBe(true)
    const parent = await call('team_workspace_dispatch', planning)
    if (parent.isError || !isJsonSchemaRecord(parent.value) || typeof parent.value.taskId !== 'string')
      throw new Error('Department planning task was not accepted')
    const head = runningMember(ctx, coordinator, memberId)
    await vi.waitFor(() => { expect(adapter.requests.some(request => request.model === 'research')).toBe(true) })
    const receipt = await call('team_workspace_dispatch', { ...planning, member_id: reviewerId,
      request_id: 'research-subtask', parent_task_id: parent.value.taskId }, head)
    expect(receipt.isError).toBe(false)
    const employee = runningMember(ctx, coordinator, reviewerId)
    expect((await call('team_workspace_dispatch', { ...planning, request_id: 'employee-dispatch' }, employee)).isError).toBe(true)
    expect((await call('team_workspace_propose_workflow', { expected_revision: ctx.teamWorkspace.getState(coordinator).revision }, head)).isError).toBe(true)
    const directory = await call('team_workspace_read', {}, head)
    expect(directory.value).toMatchObject({ manager: { name: 'General manager' }, departments: [{ leaderMemberId: memberId }] })
  })

  it('executes a local customer support update through its configured head only after the user starts the short workflow', async () => {
    const { call, ctx, coordinator, adapter } = await setup(['hang', 'hang', 'hang'])
    const departmentId = brandString<TeamDepartmentId>('customer-care')
    const before = ctx.teamWorkspace.getState(coordinator)
    await ctx.teamWorkspace.configure(coordinator, { expectedRevision: before.revision, enabled: true,
      departments: [{ id: departmentId, name: 'Customer care', responsibilities: 'Maintain customer reply guidance.', leaderMemberId: memberId }],
      members: before.members.map(member => ({ ...member, departmentId,
        role: member.id === memberId ? 'Support lead' : 'Support editor', instructions: 'Update and check customer reply guidance.' })),
    })
    await ctx.teamWorkspace.proposeWorkflow(coordinator, {
      expectedRevision: ctx.teamWorkspace.getState(coordinator).revision, id: 'reply_update', version: 2, name: 'Reply guidance update',
      graph: {
        nodes: [{ id: 'Start', name: 'Start', kind: 'start' },
          { id: 'Update', name: 'Update and check reply guidance', kind: 'agent', departmentId, writeScopes: ['support'], reviewRequired: true },
          { id: 'End', name: 'End', kind: 'end' }],
        edges: [{ id: 'BeginUpdate', from: 'Start', to: 'Update' }, { id: 'FinishUpdate', from: 'Update', to: 'End' }],
      },
    })
    const proposed = ctx.teamWorkspace.getState(coordinator)
    if (!proposed.workflow) throw new Error('Workflow proposal missing')
    const workflow = { instanceId: proposed.workflow.id, nodeId: 'Update', attempt: 1 }
    const assignment = { member_id: memberId, phase: 'execution', review_revision: 2,
      subject: 'Correct the published reply hours', description: 'Update support/replies/hours.md to match the supplied opening hours and check the result.',
      workflow, write_scopes: ['support'], request_id: 'workflow-parent' }
    expect(await call('team_workspace_dispatch', assignment)).toMatchObject({
      isError: true, error: { info: { code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' } },
    })
    expect(ctx.teamWorkspace.getState(coordinator)).toEqual(proposed)
    await ctx.teamWorkspace.startWorkflow(coordinator, { expectedRevision: proposed.revision, instanceId: proposed.workflow.id })
    expect((await call('team_workspace_dispatch', { ...assignment, member_id: reviewerId, request_id: 'skip-head' })).isError).toBe(true)
    const parent = await call('team_workspace_dispatch', assignment)
    if (parent.isError || !isJsonSchemaRecord(parent.value) || typeof parent.value.taskId !== 'string')
      throw new Error('Workflow department task was not accepted')
    const head = runningMember(ctx, coordinator, memberId)
    await vi.waitFor(() => { expect(adapter.requests.some(request => request.model === 'research')).toBe(true) })
    const directory = await call('team_workspace_read', {}, head)
    if (!isJsonSchemaRecord(directory.value) || !isJsonSchemaRecord(directory.value.workflow))
      throw new Error('Workflow directory missing')
    expect(directory.value.workflow.reviewRevision).toBe(2)
    const inputs = adapter.requests.find(request => request.model === 'research')?.messages.flatMap(message => message.content)
    expect(inputs?.some(block => block.type === 'text' && block.text.includes('"reviewRevision":2'))).toBe(true)
    const child = await call('team_workspace_dispatch', { ...planning, member_id: reviewerId, phase: 'execution',
      subject: assignment.subject, description: assignment.description,
      review_revision: directory.value.workflow.reviewRevision, parent_task_id: parent.value.taskId,
      workflow, write_scopes: ['support/replies'], request_id: 'workflow-employee' }, head)
    expect(child.isError).toBe(false)
    const employee = runningMember(ctx, coordinator, reviewerId)
    await vi.waitFor(() => { expect(adapter.requests.some(request => request.model === 'review')).toBe(true) })
    expect(ctx.agentTeams.listTasks(coordinator)).toMatchObject([
      { subject: assignment.subject, ownerId: head.id },
      { subject: assignment.subject, ownerId: employee.id },
    ])
    expect(ctx.teamWorkspace.getState(coordinator).delivery).toBeUndefined()
    expect(ctx.teamWorkspace.getState(coordinator).review).toBeUndefined()
    expect((await call('write_fixture', {}, employee)).isError).toBe(false)
    for (const model of ['research', 'review']) {
      const system = adapter.requests.find(request => request.model === model)?.messages.find(message => message.role === 'system')
      const section = system?.source.sections?.find(row => row.name === 'team-workspace:policy')
      const content = section?.state === 'active' ? system?.content[section.contentIndex] : undefined
      const guidance = content?.type === 'text' ? content.text : ''
      expect(guidance).toContain('For a clear local task, execute and self-check the accepted assignment directly')
      expect(guidance).toContain('Choose deliverables and checks appropriate to the task domain')
      expect(guidance).not.toContain('First gather research and a PRD')
      if (model === 'research') expect(guidance).toContain('do not insert planning or a department meeting without a material unresolved question')
    }
  })

  it('exposes open-ended deliverables and department-aware company guidance', async () => {
    const { coordinator, adapter } = await setup([textResponse('I will use the configured company responsibilities.')])
    coordinator.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Coordinate the configured company for this task.' }] }))
    await coordinator.whenIdle()
    const review = adapter.requests[0]?.tools?.find(tool => tool.name === 'team_workspace_request_review')
    const properties = review?.parameters.properties
    if (!isJsonSchemaRecord(properties)) throw new Error('Review tool must declare parameter properties')
    expect(properties).toMatchObject({
      scope: { type: 'object', properties: { label: { type: 'string' }, reason: { type: 'string' } } },
      workflow_change: { type: 'object', required: ['instance_id', 'attempt'], additionalProperties: false,
        description: 'Only for a real change to accepted BPMN scope or plan. Required while that workflow is running or returned; copy its current id and attempt from team_workspace_read and supply scope.reason. Omit for reviews outside BPMN.',
        properties: { instance_id: { type: 'string' }, attempt: { type: 'integer' } } },
      artifacts: { items: { properties: { kind: { type: 'string' } } } },
    })
    expect(JSON.stringify(properties.artifacts)).not.toContain('"enum"')
    const system = adapter.requests[0]?.messages.find(message => message.role === 'system')
    const section = system?.source.sections?.find(row => row.name === 'team-workspace:policy')
    const content = section?.state === 'active' ? system?.content[section.contentIndex] : undefined
    const guidance = content?.type === 'text' ? content.text : ''
    expect(guidance).toContain('department responsibilities')
    expect(guidance).toContain('primary and foreign keys')
    expect(guidance).toContain('API contract')
    expect(guidance).toContain('team_workspace_advance_workflow')
    expect(guidance).toContain('ordinary checkpoints')
    expect(guidance).toContain('For a clear local task with known scope, impact and expected result, route directly to the responsible configured department head')
    expect(guidance).toContain('do not require a meeting, PRD, prototype or architecture package for every task')
    expect(guidance).toContain('Read existing context before asking only questions that can change the result')
    expect(guidance).toContain('Only when file changes are required, set concrete task-relative paths; leave paths empty for non-file work')
    expect(guidance).not.toContain('First gather research and a PRD')
  })

  it('routes running workflow checkpoints to node review and forwards explicit scope changes', async () => {
    const { call, ctx, coordinator } = await setup()
    await call('team_workspace_propose_workflow', {
      expected_revision: ctx.teamWorkspace.getState(coordinator).revision, id: 'forecast', version: 1, name: 'Forecast review',
      nodes: [{ id: 'Start', name: 'Start', kind: 'start' }, { id: 'Check', name: 'Check forecast', kind: 'approval' },
        { id: 'End', name: 'End', kind: 'end' }],
      edges: [{ id: 'ToCheck', from: 'Start', to: 'Check' }, { id: 'ToEnd', from: 'Check', to: 'End' }],
    })
    const proposed = ctx.teamWorkspace.getState(coordinator)
    if (proposed.workflow === undefined) throw new Error('Workflow proposal missing')
    const started = await ctx.teamWorkspace.startWorkflow(coordinator, {
      expectedRevision: proposed.revision, instanceId: proposed.workflow.id,
    })
    const checkpoint = await call('team_workspace_request_review', {
      expected_revision: started.revision, content: 'Forecast evidence is ready for its normal checkpoint.',
      scope: { label: 'Forecast checkpoint', reason: 'Review the current activity output.' },
    })
    expect(checkpoint).toMatchObject({ isError: true, error: { info: { code: 'TEAM_WORKSPACE_WORKFLOW_NODE_REVIEW_REQUIRED' } } })
    expect(ctx.teamWorkspace.getState(coordinator)).toEqual(started)
    const workflowChange = { instance_id: proposed.workflow.id, attempt: proposed.workflow.attempt }
    const changed = await call('team_workspace_request_review', {
      expected_revision: started.revision, content: 'Extend the agreed forecast from one quarter to a full year.',
      scope: { label: 'Annual forecast scope', reason: 'The requested yearly horizon changes the accepted quarterly scope.' },
      workflow_change: workflowChange,
    })
    expect(changed).toMatchObject({ isError: false, value: { review: { status: 'pending' } } })
    const state = ctx.teamWorkspace.getState(coordinator)
    expect(state.workflow).toMatchObject({ id: workflowChange.instance_id, status: 'returned', attempt: workflowChange.attempt + 1 })
    expect(state.review).toMatchObject({ content: 'Extend the agreed forecast from one quarter to a full year.',
      scope: { label: 'Annual forecast scope' }, status: 'pending' })
    expect(state.review).not.toHaveProperty('workflowChange')
  })

  it.each([{ instance_id: 'workflow' }, { attempt: 1 }, { instance_id: 'workflow', attempt: 1.5 }])(
    'rejects incomplete or non-integer workflow change declarations: %j', async (workflow_change) => {
      const { call, ctx, coordinator } = await setup()
      const before = ctx.teamWorkspace.getState(coordinator)
      const result = await call('team_workspace_request_review', {
        expected_revision: before.revision, content: 'Change the accepted scope.',
        scope: { label: 'Changed scope', reason: 'The accepted deliverables must change.' }, workflow_change,
      })
      expect(result).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } })
      expect(ctx.teamWorkspace.getState(coordinator)).toEqual(before)
    },
  )

  it('returns configured departments and accepts a financial report without software stages', async () => {
    const { call, ctx, coordinator } = await setup([textResponse('I received the financial report decision.')])
    const before = ctx.teamWorkspace.getState(coordinator)
    await ctx.teamWorkspace.configure(coordinator, { expectedRevision: before.revision, enabled: true,
      departments: [{ id: brandString<TeamDepartmentId>('finance'), name: 'Finance', responsibilities: 'Review cash flow and forecast spending.' }],
      members: before.members.map(member => ({ ...member, departmentId: brandString<TeamDepartmentId>('finance') })),
    })
    const directory = await call('team_workspace_read')
    expect(directory.value).toMatchObject({ departments: [{ id: 'finance', responsibilities: 'Review cash flow and forecast spending.' }],
      members: [{ departmentId: 'finance' }, { departmentId: 'finance' }] })
    const scope = { label: 'Quarterly forecast', reason: 'This is a financial analysis, with no software prototype.' }
    const pending = await call('team_workspace_request_review', {
      expected_revision: ctx.teamWorkspace.getState(coordinator).revision,
      content: 'Forecast assumptions and sources for the owner to review.', scope,
      artifacts: [{ kind: 'quarterly-forecast', member_id: memberId, title: 'Quarterly forecast', html: '<html><body><table><tr><td>100</td></tr></table></body></html>' }],
    })
    expect(pending.isError).toBe(false)
    const proposed = ctx.teamWorkspace.getState(coordinator)
    expect(proposed.review).toMatchObject({ scope, status: 'pending', artifacts: [{ kind: 'quarterly-forecast' }] })
    expect(proposed.delivery).toBeUndefined()
    await ctx.teamWorkspace.decideReview(coordinator, { expectedRevision: proposed.revision, reviewRevision: 1, decision: 'approve' })
    await coordinator.whenIdle()
    expect((await call('team_workspace_read')).value).toMatchObject({ review: { scope, status: 'approved' } })
  })

  it('reads the organization when employees use independent context budgets', async () => {
    const { call, ctx, coordinator } = await setup()
    vi.spyOn(ctx.llm, 'resolveModelInfo').mockImplementation((provider, id) => Promise.resolve({
      provider, id, name: id, context: { contextWindow: 128000 }, defaultMaxTokens: 1024,
    }))
    const before = ctx.teamWorkspace.getState(coordinator)
    await ctx.teamWorkspace.configure(coordinator, { expectedRevision: before.revision, enabled: true,
      members: before.members.map(member => ({ ...member, model: {
        ...member.model, contextBudget: { contextWindow: 32000 },
      } })),
    })
    const result = await call('team_workspace_read')
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ members: [
      { model: { contextBudget: { contextWindow: 32000 } } },
      { model: { contextBudget: { contextWindow: 32000 } } },
    ] })
  })

  it('gives the coordinator the joint proposal and human escalation instructions', async () => {
    const { coordinator, adapter } = await setup([textResponse('I will collect the specialist proposals.')])
    coordinator.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Plan the requested work with the configured team.' }] }))
    await coordinator.whenIdle()
    const system = adapter.requests[0]?.messages.find(message => message.role === 'system')
    const section = system?.source.sections?.find(row => row.name === 'team-workspace:policy')
    expect(section?.state === 'active' ? system?.content[section.contentIndex] : undefined).toMatchInlineSnapshot(`
      {
        "text": "You are the general manager of the configured One Person Company. The user is the owner. Assign work, route questions, track dependencies and report progress; leave specialist proposals to the responsible employees. Read the organization and use department responsibilities, employee instructions, capabilities and availability to choose participants; do not require fixed department or role names. Assign department goals to the configured department head. Each head selects suitable people within their own department, decomposes the accepted task, follows progress and returns consolidated evidence. You coordinate across departments and bring unresolved decisions to the user. For a clear local task with known scope, impact and expected result, route directly to the responsible configured department head for execution and self-checks by a suitable employee or the head. Apply this across industries; do not require a meeting, PRD, prototype or architecture package for every task. Reuse matching approved scope and a ready workflow node. Otherwise propose a short BPMN plan for the user to start once, then assign execution directly without a preliminary planning task. Attach result confirmation to the work node; return outputs and evidence in the main conversation and wait for the user's final confirmation. Preserve recorded approvals, nodes and tasks in accepted BPMN or staged software workflows. Use a saved BPMN template or generate a suitable plan. Inspect the proposed graph and bind configured responsibilities and deliverables before the user starts it. Only when file changes are required, set concrete task-relative paths; leave paths empty for non-file work. Reuse the current graph instead of re-proposing an older saved version; a replacement with the same id must exceed both current and saved versions. An independent plan id does not bypass outstanding assignments or user start. Write scopes are advisory path declarations and delegation limits, not a filesystem sandbox; an empty list does not enforce read-only access. Within an accepted BPMN workflow, ordinary checkpoints follow actual assigned-task completion, then team_workspace_advance_workflow, then the user's node confirmation. Keep these checkpoints in their workflow; a global review is only for a real change to the accepted scope or plan. Ask the user to configure missing expertise instead of inventing an employee. Choose deliverables, checks and necessary reviewers from the configured industry and task responsibilities. Finance, accounting, marketing, customer support and HR use their own evidence and deliverables; other industries follow their configured requirements too. Read existing context before asking only questions that can change the result. Ambiguous goals, new systems, material cross-domain effects, permissions, safety, data changes or regulated decisions need the relevant clarification and review. Do not judge risk by file count or the label "small". Outside an accepted BPMN workflow, submit plans and deliverables with a user-language scope label and reason. Route execution only against the actual approved revision. Involve only people needed to resolve a material question or conflicting proposal. Route unresolved business decisions, budget choices and approval requests to the user; never approve on the user's behalf. Return failed reviews to the responsible employees for repair, retest and renewed review. Report completion only with the required evidence and user decision. When the accepted scope or plan changes, pause dependent execution and request the user's decision on that change. Use peer messages for clarification and progress. Route new work through an assignment. For software tasks only, select requirements, UX/UI and technical reviews according to the actual impact, using qualified configured contributors rather than fixed role names. A local correction or behavior-preserving refactor needs implementation and focused self-tests; add code review and QA coverage appropriate to its impact. Track defects through repair and verified closure. For a new system or changes requiring design, clarify requirements, then review needed UX flows, prototypes and UI, followed by the technical solution, API contract, database design, dependencies and risks. Implement against the user-approved scope; independent frontend and backend work may proceed in parallel against an agreed API contract. Outside an accepted BPMN workflow, submit the required reviews with human-readable scope labels in that order; do not reorder them to fit the older specialized workflow. Architecture views have different jobs: business-architecture shows actors, business domains and value-chain relationships; functional-architecture shows role or client features and module hierarchy; system-architecture shows application boundaries, interfaces and external dependencies; technical-architecture shows the actual technology layers and their dependencies; business-process shows steps, decisions, responsibilities and failure paths; data-architecture shows entities, primary and foreign keys, and relationship cardinality. A local change needs no diagram unless its impact requires one. A complete software system, including a simple system, needs at least business, system, technical and data views by technical review; complex software systems need all six. Explain the selected scope and omitted views to the user. Produce different content for each view, not the same boxes with new titles, and do not invent unrelated middleware. Return self-contained static HTML with native inline SVG text/tspan, shapes, lines and arrow markers; avoid foreignObject, use, external links and runtime diagram scripts. Use the user's language, clear groups and layers, labeled relationships and readable text; avoid overlapping nodes, clipped labels and color-only distinctions. When continuing an already adopted specialized software workflow, preserve its recorded architecture, prototype, execution and current-round acceptance gates. Its three acceptance perspectives are duties assigned to qualified configured people, not required role names; copy actual task evidence and obtain the user's final approval. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.",
        "type": "text",
      }
    `)
    expect(adapter.requests[0]?.tools?.filter(tool => tool.name.startsWith('team_workspace_')).map(({ name, description, parameters }) => ({ name, description, parameters })))
      .toMatchObject([
        { name: 'team_workspace_advance_workflow' },
        { name: 'team_workspace_dispatch', description: 'Dispatch a planning or approved execution assignment to a configured team member. Returns the accepted task and member conversation identifiers.', parameters: { properties: { phase: { description: 'Planning prepares requirements, proposals and domain deliverables. Execution performs the user-approved work; adopted software workflows retain their recorded gates.' } } } },
        { name: 'team_workspace_propose_workflow' },
        { name: 'team_workspace_read' },
        { name: 'team_workspace_request_review', description: 'Request the user\'s decision on a plan, domain deliverables or a change to accepted scope. Returns the pending review revision and optional software stage. Ordinary BPMN checkpoints use node confirmation.', parameters: { properties: { content: { description: 'Complete explanation and open decisions for this review. Include scope, acceptance criteria, dependencies and evidence appropriate to the stage.' } } } },
      ])
    expect(adapter.requests[0]?.tools?.find(tool => tool.name === 'team_workspace_request_review')?.parameters.properties)
      .toMatchObject({ stage: { enum: ['architecture', 'prototype', 'acceptance'] }, artifacts: { type: 'array' },
        reports: { type: 'array' }, base_revision: { type: 'integer' }, delivery_round: { type: 'integer' } })
    expect(adapter.requests[0]?.tools?.find(tool => tool.name === 'team_workspace_dispatch')?.parameters.properties)
      .toMatchObject({ planning_stage: { enum: ['architecture', 'prototype'] }, work_kind: { enum: ['development', 'acceptance'] } })
  })

  it('shows configured people and exposes no human decision tool', async () => {
    const { call, ctx, coordinator } = await setup()
    const result = await call('team_workspace_read')
    expect(result.value).toMatchObject({ members: [
      { id: 'researcher', name: 'Jules', role: 'Field research' },
      { id: 'reviewer', name: 'Samira', role: 'Research review' },
    ] })
    expect(ctx.tools.getAll(coordinator).map(tool => tool.name).filter(name => name.startsWith('team_workspace_')).sort())
      .toEqual(['team_workspace_advance_workflow', 'team_workspace_dispatch', 'team_workspace_propose_workflow', 'team_workspace_read', 'team_workspace_request_review'])
  })

  it('passes complete staged artifacts and exact baseline references through the coordinator tools', async () => {
    const { call, ctx, coordinator } = await setup([textResponse('Architecture accepted.')])
    const current = ctx.teamWorkspace.getState(coordinator)
    const technicalId = brandString<TeamMemberId>('technical')
    await ctx.teamWorkspace.configure(coordinator, { expectedRevision: current.revision, enabled: true,
      members: [...current.members, { id: technicalId, name: 'Taylor', role: 'Technical design',
        instructions: 'Design the architecture.', model: { provider: 'mock', model: 'research' } }] })
    const artifacts = [
      { kind: 'business-architecture', member_id: memberId },
      { kind: 'system-architecture', member_id: reviewerId },
      { kind: 'technical-architecture', member_id: technicalId },
      { kind: 'data-architecture', member_id: technicalId },
    ].map(artifact => ({ ...artifact, title: artifact.kind, html: '<html><body><svg><text>Architecture</text></svg></body></html>' }))
    const architecture = await call('team_workspace_request_review', {
      expected_revision: ctx.teamWorkspace.getState(coordinator).revision, stage: 'architecture', content: 'Joint architecture', artifacts,
      scope: { label: 'System architecture', reason: 'Four views describe the complete system.' },
    })
    expect(architecture.isError).toBe(false)
    expect(architecture.value).toMatchObject({ review: { stage: 'architecture', revision: 1, status: 'pending' } })
    const proposed = ctx.teamWorkspace.getState(coordinator)
    expect(proposed.review?.artifacts?.map(artifact => artifact.memberId)).toEqual([memberId, reviewerId, technicalId, technicalId])
    await ctx.teamWorkspace.decideReview(coordinator, { expectedRevision: proposed.revision, reviewRevision: 1, decision: 'approve' })
    await coordinator.whenIdle()
    const prototype = await call('team_workspace_request_review', {
      expected_revision: ctx.teamWorkspace.getState(coordinator).revision, stage: 'prototype', base_revision: 1, content: 'Product prototype',
      artifacts: [{ kind: 'prototype', member_id: memberId, title: 'Login prototype', html: '<html><body><button>Login</button></body></html>' }],
    })
    expect(prototype.isError).toBe(false)
    expect(prototype.value).toMatchObject({ review: { stage: 'prototype', revision: 2 } })
    const result = await call('team_workspace_read')
    expect(result.value).toMatchObject({ delivery: { version: 1, architecture: { revision: 1, status: 'approved' } },
      review: { stage: 'prototype', baseRevision: 1, artifacts: [{ memberId, title: 'Login prototype' }] } })
  })

  it('rejects dispatch to a person outside the configured roster', async () => {
    const { call } = await setup()
    const result = await call('team_workspace_dispatch', { ...planning, member_id: 'other' })
    expect(result).toMatchObject({ isError: true, error: { info: { name: 'HarnessError', code: 'TEAM_WORKSPACE_MEMBER_NOT_FOUND' } } })
  })

  it('requires human approval before dispatching execution', async () => {
    const { call } = await setup()
    const result = await call('team_workspace_dispatch', { ...planning, phase: 'execution', review_revision: 1 })
    expect(result).toMatchObject({ isError: true, error: { info: { name: 'HarnessError', code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' } } })
  })

  it('publishes one pending review with a revision', async () => {
    const { call, ctx, coordinator } = await setup()
    const result = await call('team_workspace_request_review', { expected_revision: 1, content: 'Interview three customers.' })
    expect(result.value).toMatchObject({ review: { revision: 1, status: 'pending' } })
    expect(ctx.teamWorkspace.getState(coordinator).review).toMatchObject({ content: 'Interview three customers.', status: 'pending' })
  })

  it('reuses a receipt on repeated dispatch and permits planning reads only', async () => {
    const { call, ctx, coordinator, adapter } = await setup()
    const accepted = await call('team_workspace_dispatch', planning)
    expect(accepted.value).toMatchObject({ memberId: 'researcher', requestId: 'interview-1' })
    const repeated = await call('team_workspace_dispatch', planning)
    expect(repeated.value).toEqual(accepted.value)
    expect(ctx.agentTeams.listTasks(coordinator)).toHaveLength(1)
    const child = runningMember(ctx, coordinator, memberId)
    await vi.waitFor(() => { expect(adapter.requests[0]?.model).toBe('research') })
    const names = adapter.requests[0]?.tools?.map(tool => tool.name)
    const system = adapter.requests[0]?.messages.find(message => message.role === 'system')
    const section = system?.source.sections?.find(row => row.name === 'team-workspace:policy')
    expect(section?.state === 'active' ? system?.content[section.contentIndex] : undefined).toMatchInlineSnapshot(`
      {
        "text": "Use your configured role, instructions and assignment to determine your responsibilities and phase. Use your recorded department responsibilities as context for the assignment, without assuming every colleague has the same tools or private history. For a clear local task, execute and self-check the accepted assignment directly; report the output and checks without creating unrelated planning documents or meetings. Use existing context first and exchange peer messages only for material questions or conflicting proposals. Choose deliverables and checks appropriate to the task domain. Do not force software architecture or prototypes onto finance, marketing, customer support or HR work. Planning returns proposals and self-contained deliverables through messages within existing planning permissions. Reconcile conflicting proposals with the responsible members when needed and send the actual deliverables to the coordinator. Perform execution only within an accepted execution assignment. Ask the appropriate configured specialists about ambiguities first. If they cannot resolve a question, send the open choices to the coordinator for the user's decision; do not guess key business decisions. When scope or a proposal changes, pause dependent execution and ask the coordinator to submit a new review. For an acceptance assignment in the existing specialized software workflow, return one plain JSON object as the complete final response: {"taskId":"<assigned task id>","area":"product|project|architecture","result":"passed|failed","content":"<actual checks and evidence>"}. Use the assigned perspective and actual result, including failures; repairs require fresh checks in the current round. Report progress, blockers and results to the coordinator. For software tasks only, select requirements, UX/UI and technical reviews according to the actual impact, using qualified configured contributors rather than fixed role names. A local correction or behavior-preserving refactor needs implementation and focused self-tests; add code review and QA coverage appropriate to its impact. Track defects through repair and verified closure. For a new system or changes requiring design, clarify requirements, then review needed UX flows, prototypes and UI, followed by the technical solution, API contract, database design, dependencies and risks. Implement against the user-approved scope; independent frontend and backend work may proceed in parallel against an agreed API contract. Outside an accepted BPMN workflow, submit the required reviews with human-readable scope labels in that order; do not reorder them to fit the older specialized workflow. Architecture views have different jobs: business-architecture shows actors, business domains and value-chain relationships; functional-architecture shows role or client features and module hierarchy; system-architecture shows application boundaries, interfaces and external dependencies; technical-architecture shows the actual technology layers and their dependencies; business-process shows steps, decisions, responsibilities and failure paths; data-architecture shows entities, primary and foreign keys, and relationship cardinality. A local change needs no diagram unless its impact requires one. A complete software system, including a simple system, needs at least business, system, technical and data views by technical review; complex software systems need all six. Explain the selected scope and omitted views to the user. Produce different content for each view, not the same boxes with new titles, and do not invent unrelated middleware. Return self-contained static HTML with native inline SVG text/tspan, shapes, lines and arrow markers; avoid foreignObject, use, external links and runtime diagram scripts. Use the user's language, clear groups and layers, labeled relationships and readable text; avoid overlapping nodes, clipped labels and color-only distinctions. When continuing an already adopted specialized software workflow, preserve its recorded architecture, prototype, execution and current-round acceptance gates. Its three acceptance perspectives are duties assigned to qualified configured people, not required role names; copy actual task evidence and obtain the user's final approval. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.",
        "type": "text",
      }
    `)
    expect(names).toContain('read_fixture')
    expect(names).not.toContain('write_fixture')
    expect(await call('read_fixture', {}, child)).toMatchObject({ content: [{ type: 'text', text: 'domain tool ran' }] })
    expect((await call('write_fixture', {}, child)).isError).toBe(true)
    expect((await call('team_workspace_request_review', { expected_revision: 1, content: 'Try a mutation.' }, child)).isError).toBe(true)
  })

  it('wakes the coordinator on approval and permits execution only for the approved revision', async () => {
    const { call, ctx, coordinator, adapter } = await setup([textResponse('I received the decision.'), 'hang'])
    await call('team_workspace_request_review', { expected_revision: 1, content: 'Interview three customers.' })
    await ctx.teamWorkspace.decideReview(coordinator, { expectedRevision: 2, reviewRevision: 1, decision: 'approve' })
    await coordinator.whenIdle()
    expect(adapter.requests[0]?.messages.flatMap(message => message.content)).toContainEqual({
      type: 'text', text: 'Team requirements review #1: approved.',
    })
    const accepted = await call('team_workspace_dispatch', { ...planning, phase: 'execution', review_revision: 1 })
    expect(accepted.value).toMatchObject({ memberId: 'researcher', requestId: 'interview-1' })
    const child = runningMember(ctx, coordinator, memberId)
    expect(ctx.agentTeams.listTasks(coordinator)).toMatchObject([{ status: 'in_progress', ownerId: child.id }])
    await vi.waitFor(() => { expect(adapter.requests[1]?.model).toBe('research') })
    const executionTools = adapter.requests[1]?.tools?.map(tool => tool.name)
    expect(executionTools).toContain('write_fixture')
    expect(executionTools).not.toContain('workflow')
    expect(await call('write_fixture', {}, child)).toMatchObject({ content: [{ type: 'text', text: 'domain tool ran' }] })
    expect((await call('workflow', {}, child)).isError).toBe(true)
    await call('team_workspace_request_review', {
      expected_revision: ctx.teamWorkspace.getState(coordinator).revision,
      content: 'Interview five customers.',
    })
    expect((await call('write_fixture', {}, child)).isError).toBe(true)
  })

  it('routes a peer question to the configured recipient with sender identity', async () => {
    const { call, ctx, coordinator } = await setup(['hang', 'hang'])
    const first = await call('team_workspace_dispatch', planning)
    const other = await call('team_workspace_dispatch', { ...planning, member_id: reviewerId, request_id: 'review-1' })
    expect(first.isError).toBe(false)
    expect(other.isError).toBe(false)
    const sender = runningMember(ctx, coordinator, memberId)
    const recipient = runningMember(ctx, coordinator, reviewerId)
    const received: UserMessage[] = []
    ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      if (agent === recipient) received.push(message)
    })
    const delivery = await call('send_message', { agent: ctx.subagents.namesOf(recipient).self, message: 'Which customers should I interview?' }, sender)
    expect(delivery.isError).toBe(false)
    expect(received).toHaveLength(1)
    expect(received[0]?.source).toMatchObject({ kind: 'agent-message', senderSessionId: sender.id })
    expect(received[0]?.content).toContainEqual({ type: 'text', text: 'Which customers should I interview?' })
  })

  it('rejects peer messages to an agent outside the roster', async () => {
    const { call, ctx, coordinator } = await setup()
    const outsider = await ctx.subagents.startActivation({
      parent: coordinator,
      provider: 'spawn',
      label: 'Other agent',
      prompt: [{ type: 'text', text: 'An existing agent outside the configured roster.' }],
      delivery: 'parent',
      signal,
    })
    const denied = await call('send_message', { agent: outsider.name, message: 'Work on the assignment.' })
    expect(denied).toMatchObject({ isError: true, error: { info: { name: 'HarnessError', code: 'TEAM_WORKSPACE_TOOL_DENIED' } } })
  })

  it('blocks local overrides through the executor and removes policies on unload', async () => {
    const { call, ctx, coordinator, fiber } = await setup()
    expect(ctx.tools.get('write_fixture', coordinator)).toBeUndefined()
    const denied = await call('scoped_write_fixture')
    expect(denied).toMatchObject({ isError: true, error: { info: { name: 'HarnessError', code: 'TEAM_WORKSPACE_TOOL_DENIED' } } })
    await fiber.dispose()
    expect(ctx.tools.get('team_workspace_read', coordinator)).toBeUndefined()
    expect(await call('write_fixture')).toMatchObject({ content: [{ type: 'text', text: 'domain tool ran' }] })
    expect(await call('scoped_write_fixture')).toMatchObject({ content: [{ type: 'text', text: 'domain tool ran' }] })
  })
})
