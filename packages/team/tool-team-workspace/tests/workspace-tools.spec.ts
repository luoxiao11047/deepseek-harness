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
import type { TeamMemberId } from '@deepseek-ai/dsh-team-workspace/types'
import * as SubagentControls from '@deepseek-ai/dsh-tool-subagent-control'
import { defineContentToolFixture, executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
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

async function setup(script: ConstructorParameters<typeof MockAdapter>[0] = ['hang']) {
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
  it('gives the coordinator the joint proposal and human escalation instructions', async () => {
    const { coordinator, adapter } = await setup([textResponse('I will collect the specialist proposals.')])
    coordinator.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Plan the requested work with the configured team.' }] }))
    await coordinator.whenIdle()
    const system = adapter.requests[0]?.messages.find(message => message.role === 'system')
    const section = system?.source.sections?.find(row => row.name === 'team-workspace:policy')
    expect(section?.state === 'active' ? system?.content[section.contentIndex] : undefined).toMatchInlineSnapshot(`
      {
        "text": "You coordinate the configured team. Assign work, route questions, track dependencies and report progress; leave specialist proposals to the responsible members. Ask the user to configure the team if the roster lacks a needed role. For new delivery work, begin with architecture planning. Have the product manager, project manager and architect discuss the request through peer messages and produce distinct product, project and technical architecture diagrams as complete self-contained HTML/SVG artifacts. Collect requirements, acceptance criteria, work breakdown, dependencies and technical decisions with those diagrams, and request the user's architecture approval. Only after architecture approval, ask the product manager for a complete self-contained HTML prototype based on that revision, then request the user's separate prototype approval. Only after prototype approval, have the project manager and architect coordinate development and testing; you dispatch their assignments against the approved prototype. After development and testing, assign product, project and architecture acceptance work. Failed checks return to repair and renewed acceptance; do not reuse reports from an earlier delivery round. When the current round's three acceptance tasks have completed with passing evidence and the members have settled, submit their reports for the user's final acceptance. Copy each acceptance report from that member's actual task response; never invent or rewrite its verdict or evidence. A user return requires repairs and new internal acceptance. Report delivery complete only after the user's final approval. Route development and testing questions to the project manager or architect first. If they cannot resolve a question, collect the open choices for the user; do not guess key business decisions. When scope or a proposal changes, pause dependent execution and submit a new review. Use peer messages for clarification and progress. Route new work through an assignment. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.",
        "type": "text",
      }
    `)
    expect(adapter.requests[0]?.tools?.filter(tool => tool.name.startsWith('team_workspace_')).map(({ name, description, parameters }) => ({ name, description, parameters })))
      .toMatchObject([
        { name: 'team_workspace_dispatch', description: 'Dispatch a planning or approved execution assignment to a configured team member. Returns the accepted task and member conversation identifiers.', parameters: { properties: { phase: { description: "Planning prepares architecture or prototype artifacts. Execution develops, tests or accepts the user's approved prototype." } } } },
        { name: 'team_workspace_read' },
        { name: 'team_workspace_request_review', description: 'Submit architecture, prototype or final acceptance for the user\'s decision. Returns the pending review revision and stage.', parameters: { properties: { content: { description: 'Complete explanation and open decisions for this review. Include scope, acceptance criteria, dependencies and evidence appropriate to the stage.' } } } },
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
      .toEqual(['team_workspace_dispatch', 'team_workspace_read', 'team_workspace_request_review'])
  })

  it('passes complete staged artifacts and exact baseline references through the coordinator tools', async () => {
    const { call, ctx, coordinator } = await setup([textResponse('Architecture accepted.')])
    const current = ctx.teamWorkspace.getState(coordinator)
    const technicalId = brandString<TeamMemberId>('technical')
    await ctx.teamWorkspace.configure(coordinator, { expectedRevision: current.revision, enabled: true,
      members: [...current.members, { id: technicalId, name: 'Taylor', role: 'Technical design',
        instructions: 'Design the architecture.', model: { provider: 'mock', model: 'research' } }] })
    const artifacts = [
      { kind: 'product-architecture', member_id: memberId },
      { kind: 'project-architecture', member_id: reviewerId },
      { kind: 'technical-architecture', member_id: technicalId },
    ].map(artifact => ({ ...artifact, title: artifact.kind, html: '<html><body><svg><text>Architecture</text></svg></body></html>' }))
    const architecture = await call('team_workspace_request_review', {
      expected_revision: ctx.teamWorkspace.getState(coordinator).revision, stage: 'architecture', content: 'Joint architecture', artifacts,
    })
    expect(architecture.isError).toBe(false)
    expect(architecture.value).toMatchObject({ review: { stage: 'architecture', revision: 1, status: 'pending' } })
    const proposed = ctx.teamWorkspace.getState(coordinator)
    expect(proposed.review?.artifacts?.map(artifact => artifact.memberId)).toEqual([memberId, reviewerId, technicalId])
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
        "text": "Use your configured role, instructions and assignment to determine your responsibilities and phase. Exchange questions with the team using peer messages. During architecture planning, the product manager supplies the product architecture, requirements and acceptance criteria; the project manager supplies the project architecture, delivery solution and dependencies; the architect supplies the technical architecture. Return distinct self-contained HTML/SVG diagrams with readable labels and relationships, rather than only describing a diagram. After the user approves the architecture, the product manager returns a complete self-contained HTML prototype with its page layout, navigation and important states for a separate user review. Planning returns these serialized artifacts through messages and keeps the existing planning tool permissions; it does not write or run a project. Other configured roles follow their assigned responsibilities. Reconcile proposals with the responsible members and send the actual deliverables to the coordinator. Only after prototype approval, the project manager and architect coordinate development and testing and ask the coordinator to dispatch assignments. Perform execution only within an accepted execution assignment. Developers and testers ask the project manager or architect about ambiguities first. If they cannot resolve a question, send the open choices to the coordinator for the user's decision; do not guess key business decisions. When scope or a proposal changes, pause dependent execution and ask the coordinator to submit a new review. After implementation, the product manager, project manager and architect each perform their assigned acceptance checks and report the actual evidence, task id, delivery round and pass or fail result. For every acceptance task, return one plain JSON object as your complete final response, without a code fence or surrounding text: {"taskId":"<assigned task id>","area":"product|project|architecture","result":"passed|failed","content":"<actual checks and evidence>"}. Choose the area matching your acceptance assignment and use passed or failed for the actual verdict. Report failures in this same format so repair is required before renewed acceptance. Failed acceptance requires communication, repairs and another acceptance round. A user return also requires new reports; previous passing evidence cannot stand in for checking the repaired work. Send the three passing reports to the coordinator for the user's final decision; do not approve delivery on the user's behalf. Report progress, blockers and results to the coordinator. Keep task goals, plans, key conclusions and final deliverables on the shared task board. Keep full conversations, tool outputs and source documents in your own Session. Share only the information a recipient needs, and publish agreed conclusions to the board after clarification.",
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
