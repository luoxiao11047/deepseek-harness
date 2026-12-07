import { afterEach, describe, expect, it, vi } from 'vitest'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, FiberState } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import TeamService from '@deepseek-ai/dsh-agent-team'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import BasicCompaction from '@deepseek-ai/dsh-compaction-basic'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import Skills from '@deepseek-ai/dsh-skill'
import { zipSync, strToU8 } from 'fflate/browser'
import { TestCredentials } from '../../../mcp/mcp-client/tests/credential-fixture.ts'
import { startHttpMcpFixture, type HttpMcpFixture } from '../../../mcp/mcp-client/tests/http-fixture.ts'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountWorkingDirectoryFixture } from '../../../subagent/subagent/tests/working-directory-fixture.ts'
import { TestSessionQuery } from '../../agent-team/tests/test-session-query.ts'
import Workspace from '../src/index.ts'
import type { DispatchTeamRequest, RequestTeamReview, TeamMemberId } from '../src/types.ts'
import { importSkill } from '../src/skill-bundle.ts'

const storageRoots: string[] = []
const contexts = new Set<Context>()
const endpoints: HttpMcpFixture[] = []
const member = (id: string) => ({
  id: brandString<TeamMemberId>(id),
  name: id,
  role: 'Analyst',
  instructions: 'Study the requirements.',
  model: { provider: 'mock', model: id },
})

const close = async (ctx: Context) => {
  await ctx.fiber.dispose()
  contexts.delete(ctx)
}
afterEach(async () => {
  try {
    for (const ctx of contexts) await close(ctx)
  } finally {
    for (const endpoint of endpoints.splice(0)) await endpoint.close()
    for (const root of storageRoots.splice(0))
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

const stack = async (
  storage: string,
  script: ConstructorParameters<typeof MockAdapter>[0] = Array.from({ length: 32 }, () =>
    textResponse('Acknowledged'),
  ),
) => {
  const ctx = new Context()
  contexts.add(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await mountWorkingDirectoryFixture(ctx)
  await ctx.plugin(Jsonl, { root: storage, compression: 'none' })
  await ctx.plugin(TestSessionQuery)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(Subagents)
  await ctx.plugin(Spawn, { providerName: 'spawn' })
  await ctx.plugin(TeamService)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(storage, 'member-storage') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const workspaceFiber = await ctx.plugin(Workspace, { historyWindow: 16 })
  const adapter = new MockAdapter(script)
  vi.spyOn(adapter, 'listModels').mockImplementation(provider =>
    Promise.resolve(['alice', 'bob', 'sender', 'recipient'].map(id => ({ provider, id, name: id }))),
  )
  ctx.llm.registerAdapter(['mock'], adapter)
  return { ctx, adapter, workspaceFiber }
}

describe('role team recovery', () => {
  it('requires approved architecture and prototype, renews acceptance after repairs and freezes final delivery', { timeout: 45000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-staged-team-'))
    storageRoots.push(dir)
    const response = (options: GenerateOptions, result: 'passed' | 'failed') => {
      const block = options.messages.flatMap(message => message.role === 'user' ? message.content : [])
        .findLast(item => item.type === 'text' && item.text.startsWith('{'))
      if (block?.type === 'text') {
        const input: unknown = JSON.parse(block.text)
        if (typeof input === 'object' && input !== null && 'workKind' in input && input.workKind === 'acceptance' &&
          'taskId' in input && typeof input.taskId === 'string')
          return textResponse(JSON.stringify({ taskId: input.taskId,
            area: options.model === 'alice' ? 'product' : options.model === 'bob' ? 'project' : 'architecture',
            result, content: 'Inspected the implementation and passed.' }))
      }
      return textResponse('Acknowledged')
    }
    const script: ConstructorParameters<typeof MockAdapter>[0] = Array.from({ length: 32 }, () => options => response(options, 'passed'))
    const { ctx } = await stack(dir, script)
    ctx.on('agent/pre-step', async ({ agent }, next) => agent.session.header.origin === 'subagent'
      ? next() : { kind: 'reject' as const })
    const root = await ctx.agentLoop.create(SessionId('staged-lead'), { provider: 'mock', model: 'lead' })
    const members = ['alice', 'bob', 'sender'].map(member)
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members })
    const propose = (input: Omit<RequestTeamReview, 'expectedRevision'>) => ctx.teamWorkspace.requestReview(root, {
      ...input, expectedRevision: ctx.teamWorkspace.getState(root).revision,
    })
    const decide = (decision: 'approve' | 'request_changes') => {
      const state = ctx.teamWorkspace.getState(root)
      return ctx.teamWorkspace.decideReview(root, { expectedRevision: state.revision,
        reviewRevision: state.review!.revision, decision })
    }
    const assignment = (requestId: string, person = members[0]!) => ({
      requestId, memberId: person.id, subject: requestId, description: 'Complete the assigned work',
    })
    const artifacts = (['product-architecture', 'project-architecture', 'technical-architecture'] as const)
      .map((kind, index) => ({ kind, memberId: members[index]!.id, title: kind, html: `<svg><text>${kind}</text></svg>` }))
    await expect(propose({ content: 'No architecture yet', stage: 'prototype', baseRevision: 1,
      artifacts: [{ kind: 'prototype', memberId: members[0]!.id, title: 'Prototype', html: '<html>App</html>' }] }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    await propose({ content: 'Three architecture views', stage: 'architecture', artifacts })
    expect(ctx.teamWorkspace.getState(root).delivery).toEqual({ version: 1, round: 1 })
    await expect(propose({ content: 'Cannot downgrade' })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STAGE_REQUIRED' })
    await expect(ctx.teamWorkspace.dispatch(root, { ...assignment('early'), phase: 'execution',
      reviewRevision: 1, workKind: 'development' })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    await decide('approve')
    const prototype = { content: 'Interactive product prototype', stage: 'prototype' as const, baseRevision: 1,
      artifacts: [{ kind: 'prototype' as const, memberId: members[0]!.id, title: 'Prototype', html: '<html>App</html>' }] }
    await expect(propose({ ...prototype, baseRevision: 99 })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    await propose(prototype)
    await decide('approve')
    await root.whenIdle()
    const execute = async (id: string, workKind: 'development' | 'acceptance', index: number) => {
      const receipt = await ctx.teamWorkspace.dispatch(root, { ...assignment(id, members[index]), phase: 'execution',
        reviewRevision: 2, workKind })
      await vi.waitFor(() => { expect(ctx.agents.get(receipt.sessionId)).toBeUndefined() })
      return receipt
    }
    const finish = async (taskId: Awaited<ReturnType<typeof execute>>['taskId']) => {
      const task = ctx.agentTeams.getTask(root, taskId)
      await ctx.agentTeams.updateTask(root, { taskId, expectedRevision: task.revision, action: 'complete' })
    }
    const development = await execute('develop', 'development', 0)
    await expect(ctx.teamWorkspace.dispatch(root, { ...assignment('waiting-development'), phase: 'execution',
      reviewRevision: 2, workKind: 'development', blockedBy: [development.taskId] }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_TASK_BLOCKED' })
    const waiting = ctx.agentTeams.listTasks(root).find(task => task.subject === 'waiting-development')!
    root.session.append('workspace-team/assignment', { request: { ...assignment('retired-no-task'), phase: 'execution',
      reviewRevision: 2, workKind: 'development' }, sessionId: development.sessionId, deliveryRound: 1, status: 'reserved' })
    await ctx.teamWorkspace.releaseAssignment(root, { expectedRevision: ctx.teamWorkspace.getState(root).revision,
      requestId: 'retired-no-task' })
    const acceptance = await Promise.all(members.map((_, i) => execute(`accept-${i}`, 'acceptance', i)))
    const reports = acceptance.map((receipt, i) => ({ area: (['product', 'project', 'architecture'] as const)[i]!,
      memberId: members[i]!.id, taskId: receipt.taskId, result: 'passed' as const, content: 'Inspected the implementation and passed.' }))
    const final = { content: 'Ready for final acceptance', stage: 'acceptance' as const, baseRevision: 2, deliveryRound: 1, reports }
    await expect(propose(final)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ACCEPTANCE_INCOMPLETE' })
    await Promise.all([development, ...acceptance].map(receipt => finish(receipt.taskId)))
    await expect(propose(final)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ACCEPTANCE_INCOMPLETE' })
    expect(ctx.teamWorkspace.getState(root).members[0]?.recoveryRequestId).toBe('waiting-development')
    await ctx.teamWorkspace.releaseAssignment(root, { expectedRevision: ctx.teamWorkspace.getState(root).revision,
      requestId: 'waiting-development' })
    await ctx.agentTeams.updateTask(root, { taskId: waiting.id, expectedRevision: waiting.revision, action: 'delete' })
    for (const [index, receipt] of acceptance.entries()) {
      using observed = await ctx.sessionQuery.observeSession(receipt.sessionId, { projectionMode: 'none' })
      expect(observed.events.filter(event => event.type === 'assistant/message').map(event =>
        event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')))
        .toContain(JSON.stringify({ taskId: receipt.taskId, area: ['product', 'project', 'architecture'][index], result: 'passed',
          content: 'Inspected the implementation and passed.' }))
      expect(observed.events.filter(event => event.type === 'user/message').map(event => event.data.source))
        .toContainEqual(expect.objectContaining({ kind: 'agent-message', senderSessionId: root.id }))
    }
    await expect(propose({ ...final, reports: reports.map(report => ({ ...report, memberId: members[0]!.id })) }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_INVALID_REVIEW' })
    await expect(propose({ ...final, reports: reports.map(report => ({ ...report, content: 'Boss invented evidence' })) }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ACCEPTANCE_INCOMPLETE' })
    script.unshift(textResponse('I need another check before confirming.'))
    await ctx.subagents.sendMessage(root, acceptance[0]!.sessionId, [{ type: 'text', text: 'Confirm the final verdict.' }],
      { signal: new AbortController().signal })
    await vi.waitFor(() => { expect(ctx.agents.get(acceptance[0]!.sessionId)).toBeUndefined() })
    await expect(propose(final)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ACCEPTANCE_INCOMPLETE' })
    await ctx.subagents.sendMessage(root, acceptance[0]!.sessionId, [{ type: 'text', text: 'Return your final structured verdict.' }],
      { signal: new AbortController().signal })
    await vi.waitFor(() => { expect(ctx.agents.get(acceptance[0]!.sessionId)).toBeUndefined() })
    await propose(final)
    await expect(execute('pending-repair', 'development', 0)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_DELIVERY_FROZEN' })
    await decide('request_changes')
    expect(ctx.teamWorkspace.getState(root).delivery?.round).toBe(2)
    await expect(propose(final)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ACCEPTANCE_INCOMPLETE' })
    const withoutRepair = await Promise.all(members.map((_, i) => execute(`without-repair-${i}`, 'acceptance', i)))
    await Promise.all(withoutRepair.map(receipt => finish(receipt.taskId)))
    await expect(propose({ ...final, deliveryRound: 2,
      reports: reports.map((report, i) => ({ ...report, taskId: withoutRepair[i]!.taskId })) }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ACCEPTANCE_INCOMPLETE' })
    const repair = await execute('repair', 'development', 0)
    await finish(repair.taskId)
    await expect(propose({ ...final, deliveryRound: 2 })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ACCEPTANCE_INCOMPLETE' })
    const renewed = await Promise.all(members.map((_, i) => execute(`renew-${i}`, 'acceptance', i)))
    await Promise.all(renewed.map(receipt => finish(receipt.taskId)))
    script.unshift(options => response(options, 'failed'))
    const failed = await execute('failed-extra-acceptance', 'acceptance', 0)
    await finish(failed.taskId)
    await expect(propose({ ...final, deliveryRound: 3,
      reports: reports.map((report, i) => ({ ...report, taskId: renewed[i]!.taskId })) }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ACCEPTANCE_INCOMPLETE' })
    const internalRepair = await execute('internal-repair', 'development', 0)
    expect(ctx.teamWorkspace.getState(root).delivery?.round).toBe(4)
    await finish(internalRepair.taskId)
    await expect(propose({ ...final, deliveryRound: 4,
      reports: reports.map((report, i) => ({ ...report, taskId: renewed[i]!.taskId })) }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ACCEPTANCE_INCOMPLETE' })
    const lastRound = await Promise.all(members.map((_, i) => execute(`last-${i}`, 'acceptance', i)))
    await Promise.all(lastRound.map(receipt => finish(receipt.taskId)))
    await propose({ ...final, deliveryRound: 4, reports: reports.map((report, i) => ({ ...report, taskId: lastRound[i]!.taskId })) })
    await decide('approve')
    await expect(propose({ ...final, deliveryRound: 4,
      reports: reports.map((report, i) => ({ ...report, taskId: lastRound[i]!.taskId })) }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_DELIVERY_FROZEN' })
    await expect(execute('after-final', 'development', 0)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_DELIVERY_FROZEN' })
    const events = root.session.snapshotEvents()
    expect(events.filter(event => event.type === 'workspace-team/delivery-workflow')).toHaveLength(1)
    const decisions = events.filter(event => event.type === 'user/message')
    expect(decisions.every(event => !event.data.content.some(block => block.type === 'text' && block.text.startsWith('{')))).toBe(true)
    const saved = ctx.teamWorkspace.getState(root)
    await ctx.sessions.flush(root.session)
    await root.whenIdle()
    await close(ctx)
    const restored = await stack(dir)
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try { expect(restored.ctx.teamWorkspace.getState(handle.agent)).toEqual(saved) }
    finally { await handle.dispose() }
  })

  it('flushes adoption before creating staged work and rejects mutations after malformed workflow data', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-staged-durability-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('durable-stages'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    await ctx.teamWorkspace.requestReview(root, { expectedRevision: ctx.teamWorkspace.getState(root).revision,
      content: 'Legacy proposal pending before staged adoption' })
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const flush = ctx.sessions.flush.bind(ctx.sessions)
    const spy = vi.spyOn(ctx.sessions, 'flush').mockImplementation(async (session) => {
      if (session === root.session && root.session.snapshotEvents().at(-1)?.type === 'workspace-team/delivery-workflow') {
        entered.resolve(undefined)
        await release.promise
      }
      return flush(session)
    })
    try {
      const pending = ctx.teamWorkspace.dispatch(root, { requestId: 'architecture-planning', memberId: alice.id,
        phase: 'planning', planningStage: 'architecture', subject: 'Architecture', description: 'Return serialized diagrams.' })
      await entered.promise
      expect(ctx.agentTeams.listTasks(root)).toHaveLength(0)
      expect(ctx.teamWorkspace.getState(root).members[0]?.sessionId).toBeUndefined()
      release.resolve(undefined)
      const receipt = await pending
      await vi.waitFor(() => { expect(ctx.agents.get(receipt.sessionId)).toBeUndefined() })
      await expect(ctx.teamWorkspace.decideReview(root, { expectedRevision: ctx.teamWorkspace.getState(root).revision,
        reviewRevision: 1, decision: 'approve' })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STAGE_REQUIRED' })
      const before = root.session.seq
      root.session.append('workspace-team/review', { revision: 2, content: 'Cannot downgrade', status: 'pending' })
      expect(ctx.teamWorkspace.getState(root).failure).toContain('explicit review stage')
      await expect(ctx.teamWorkspace.dispatch(root, { requestId: 'after-invalid', memberId: alice.id,
        phase: 'planning', planningStage: 'architecture', subject: 'Plan', description: 'Plan' }))
        .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STATE_INVALID' })
      expect(root.session.seq).toBe(before + 1)
      expect(ctx.agentTeams.listTasks(root)).toHaveLength(1)
    } finally { release.resolve(undefined); spy.mockRestore() }
  })
  it('uses the member model output default independently of the coordinator before and after restart', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-member-output-default-'))
    storageRoots.push(dir)
    const budgetStack = async () => {
      const result = await stack(dir)
      const resolveModel = result.adapter.resolveModel.bind(result.adapter)
      vi.spyOn(result.adapter, 'resolveModel').mockImplementation(async (provider, model) => ({
        ...await resolveModel(provider, model), context: { contextWindow: 128000 }, defaultMaxTokens: 4096,
      }))
      await result.ctx.plugin(TokenMeter)
      await result.ctx.plugin(BasicCompaction, { auto: false })
      result.ctx.on('agent/pre-step', async ({ agent }, next) =>
        agent.session.header.origin === 'subagent' ? next() : { kind: 'reject' as const })
      return result
    }
    const { ctx, adapter } = await budgetStack()
    const root = await ctx.agentLoop.create(SessionId('output-lead'), {
      provider: 'mock', model: 'lead', maxTokens: 65536,
    })
    const alice = { ...member('alice'), model: { provider: 'mock', model: 'alice',
      contextBudget: { contextWindow: 32000 } } }
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    const request: DispatchTeamRequest = { memberId: alice.id, requestId: 'first-output',
      phase: 'planning', subject: 'Study', description: 'Study requirements' }
    const first = await ctx.teamWorkspace.dispatch(root, request)
    await vi.waitFor(() => {
      expect(adapter.requests).toHaveLength(1)
      expect(ctx.agents.get(first.sessionId)).toBeUndefined()
    })
    expect(adapter.requests[0]).toMatchObject({ model: 'alice', maxTokens: 4096 })
    expect(root.options.maxTokens).toBe(65536)
    {
      await using stored = await ctx.sessionPersistence.open(first.sessionId, 'read')
      const { events } = await stored.read()
      expect(events.findLast(event => event.type === 'request/header')?.data.header).toMatchObject({
        config: { maxTokens: 4096 }, adapterDefaults: { maxTokens: true }, contextBudget: { contextWindow: 32000 },
      })
    }
    await ctx.sessions.flush(root.session)
    await close(ctx)
    const restored = await budgetStack()
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id,
      agentOptions: { provider: 'mock', model: 'lead', maxTokens: 65536 } })
    try {
      const continued = await restored.ctx.teamWorkspace.dispatch(handle.agent, { ...request, requestId: 'resumed-output' })
      expect(continued.sessionId).toBe(first.sessionId)
      await vi.waitFor(() => {
        expect(restored.adapter.requests).toHaveLength(1)
        expect(restored.ctx.agents.get(first.sessionId)).toBeUndefined()
      })
      expect(restored.adapter.requests[0]).toMatchObject({ model: 'alice', maxTokens: 4096 })
      await using stored = await restored.ctx.sessionPersistence.open(first.sessionId, 'read')
      const { events } = await stored.read()
      expect(events.findLast(event => event.type === 'request/header')?.data.header).toMatchObject({
        config: { maxTokens: 4096 }, adapterDefaults: { maxTokens: true }, contextBudget: { contextWindow: 32000 },
      })
    } finally { await handle.dispose() }
  })

  it('records budgets before roster and child selections without inheriting the coordinator budget for defaults', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-member-budget-'))
    storageRoots.push(dir)
    const { ctx, adapter } = await stack(dir)
    const resolveModel = adapter.resolveModel.bind(adapter)
    vi.spyOn(adapter, 'resolveModel').mockImplementation(async (provider, model) => ({
      ...await resolveModel(provider, model), context: { contextWindow: 128000 }, defaultMaxTokens: 4096,
    }))
    ctx.on('agent/pre-step', () => Promise.resolve({ kind: 'reject' as const }))
    const root = await ctx.agentLoop.create(SessionId('budget-lead'), {
      provider: 'mock', model: 'lead', contextBudget: { contextWindow: 64000 },
    })
    const alice = { ...member('alice'), model: { provider: 'mock', model: 'alice',
      contextBudget: { contextWindow: 32000 } } }
    const bob = member('bob')
    const before = root.session.seq
    await expect(ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true,
      members: [{ ...alice, model: { ...alice.model, contextBudget: { contextWindow: 4096 } } }] }))
      .rejects.toMatchObject({ code: 'INVALID_CONTEXT_BUDGET' })
    expect(root.session.seq).toBe(before)
    expect(adapter.requests).toHaveLength(0)
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice, bob] })
    const rootEvents = root.session.snapshotEvents()
    const configured = rootEvents.findIndex(event => event.type === 'workspace-team/configure')
    expect(rootEvents[configured - 1]?.type).toBe('context-budget/required')
    for (const person of [alice, bob]) {
      const receipt = await ctx.teamWorkspace.dispatch(root, { memberId: person.id,
        requestId: person.id + '-budget', phase: 'planning', subject: 'Study', description: 'Study requirements' })
      await vi.waitFor(() => { expect(ctx.agents.get(receipt.sessionId)).toBeUndefined() })
      await using stored = await ctx.sessionPersistence.open(receipt.sessionId, 'read')
      const { events } = await stored.read()
      const selected = events.findIndex(event => event.type === 'model/selection')
      expect(events[selected]?.data).toEqual(person.model)
      if (person === alice) expect(events[selected - 1]?.type).toBe('context-budget/required')
      else expect(events.some(event => event.type === 'context-budget/required')).toBe(false)
    }
    expect(adapter.requests).toHaveLength(0)
  })

  it('drains a member startup blocked on marker durability before unloading and creates no late provider', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-member-unload-startup-'))
    storageRoots.push(dir)
    const { ctx, adapter, workspaceFiber } = await stack(dir)
    await ctx.plugin(Skills)
    const root = await ctx.agentLoop.create(SessionId('unload-lead'), { provider: 'mock', model: 'lead' })
    const skill = importSkill('review.zip', zipSync({
      'SKILL.md': strToU8('---\nname: review\ndescription: Review designs\n---\nPrivate instructions.'),
    }))
    const alice = { ...member('alice'), capabilities: { skills: [skill], mcp: [] } }
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    let child: Agent | undefined
    let mountCalls = () => 0
    let restoreMount = () => {}
    ctx.on('agent/created', ({ agent }) => {
      if (agent.session.header.origin !== 'subagent') return
      child = agent
      const mount = vi.spyOn(agent.ctx, 'plugin')
      mountCalls = () => mount.mock.calls.length
      restoreMount = () => { mount.mockRestore() }
    }, { prepend: true })
    const flush = ctx.sessions.flush.bind(ctx.sessions)
    const flushSpy = vi.spyOn(ctx.sessions, 'flush').mockImplementation(async (session) => {
      if (session.header.origin === 'subagent') {
        entered.resolve(undefined)
        await release.promise
      }
      return flush(session)
    })
    const pending = ctx.teamWorkspace.dispatch(root, { memberId: alice.id, requestId: 'unload-private',
      phase: 'planning', subject: 'Inspect', description: 'Inspect designs' })
    const rejected = expect(pending).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_DELIVERY_UNCONFIRMED' })
    let unloaded: Promise<void> | undefined
    try {
      await entered.promise
      unloaded = workspaceFiber.dispose()
      await vi.waitFor(() => { expect(workspaceFiber.state).toBe(FiberState.UNLOADING) })
      release.resolve(undefined)
      await rejected
      await unloaded
      expect(mountCalls()).toBe(0)
      expect(adapter.requests).toEqual([])
      expect(child && ctx.agents.get(child.id)).toBeUndefined()
      expect((await ctx.skills.list()).map(row => row.name)).toEqual([])
    } finally {
      release.resolve(undefined)
      await rejected
      await unloaded
      flushSpy.mockRestore()
      restoreMount()
    }
  })

  it('filters disabled members from a new roster and records required markers for metadata-only members', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-member-metadata-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('metadata-lead'), { provider: 'mock', model: 'lead' })
    await expect(ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true,
      members: [{ ...member('alice'), enabled: false }] })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_INVALID_ROSTER' })
    const view = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true,
      members: [{ ...member('alice'), description: 'Design reviewer' }, { ...member('bob'), enabled: false }] })
    expect(view.members.map(row => row.id)).toEqual(['alice'])
    const selected = root.session.snapshotEvents().filter(event => event.type.startsWith('workspace-team/'))
    expect(selected.map(event => event.type)).toEqual(['workspace-team/capabilities', 'workspace-team/configure'])
    expect(selected[0]?.data).toEqual({ memberId: 'alice', capabilities: { skills: [], mcp: [] } })
  })

  it('refuses a legacy member conversation with an accepted marker when its durable snapshot is missing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-member-missing-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('missing-lead'), { provider: 'mock', model: 'lead' })
    const alice = { ...member('alice'), description: 'Accepted member' }
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    const request: DispatchTeamRequest = { memberId: alice.id, requestId: 'legacy', phase: 'planning', subject: 'Inspect', description: 'Inspect designs' }
    const sessionId = SessionId('legacy-member-id')
    root.session.append('workspace-team/assignment', { request, sessionId, status: 'reserved' })
    const receipt = await ctx.teamWorkspace.dispatch(root, request)
    expect(receipt.sessionId).toBe(sessionId)
    await vi.waitFor(() => { expect(ctx.agents.get(sessionId)).toBeUndefined() })
    await ctx.sessions.flush(root.session)
    await close(ctx)
    await rm(join(dir, 'member-storage', 'team_member_capabilities', 'members', sessionId + '.json'))
    const restored = await stack(dir)
    await expect(restored.ctx.agents.resume({ resumeSessionId: sessionId,
      agentOptions: { provider: 'mock', model: 'alice' } })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_CAPABILITIES_MISSING' })
    expect(restored.adapter.requests).toEqual([])
  })

  it('mounts private skills and authenticated MCP before the first request, isolates peers and restores accepted resources', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-member-resources-'))
    storageRoots.push(dir)
    const endpoint = await startHttpMcpFixture()
    endpoints.push(endpoint)
    const { ctx, adapter } = await stack(dir, ['hang', 'hang'])
    await ctx.plugin(Skills)
    await ctx.plugin(TestCredentials)
    const credentials = ctx.credentials as TestCredentials
    credentials.values.set('MEMBER_TOKEN', 'first-private-token')
    ctx.skills.register({ name: 'public', description: 'Shared resource', content: 'Shared instructions', source: 'runtime' })
    const skill = importSkill('review.zip', zipSync({
      'review/SKILL.md': strToU8('---\nname: review\ndescription: Review designs\n---\nFollow the private checklist.'),
    }))
    const alice = { ...member('alice'), description: 'Private design reviewer', enabled: true,
      capabilities: { skills: [skill], mcp: [{ name: 'docs', enabled: true, transport: 'streamable-http' as const,
        command: '', args: [], env: '{}', cwd: '', url: endpoint.url,
        headers: '{"Authorization":"Bearer ${credential:MEMBER_TOKEN}"}', timeoutMs: 5000 }] } }
    const root = await ctx.agentLoop.create(SessionId('resource-lead'), { provider: 'mock', model: 'lead' })
    const observed = new Map<string, string[]>()
    ctx.on('agent/created', async ({ agent }) => {
      if (agent.session.header.origin !== 'subagent') return
      expect(adapter.requests.some(request => request.model === agent.model.current()?.model)).toBe(false)
      observed.set(agent.model.current()!.model, (await ctx.skills.list({ scope: agent })).map(row => row.name))
    })
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice, member('bob')] })
    const events = root.session.snapshotEvents()
    expect(events.findIndex(event => event.type === 'workspace-team/capabilities')).toBeLessThan(
      events.findIndex(event => event.type === 'workspace-team/configure'))
    const request: DispatchTeamRequest = { memberId: alice.id, requestId: 'inspect', phase: 'planning', subject: 'Inspect', description: 'Inspect designs' }
    const receipt = await ctx.teamWorkspace.dispatch(root, request)
    const peer = await ctx.teamWorkspace.dispatch(root, { ...request, memberId: member('bob').id, requestId: 'peer' })
    await vi.waitFor(() => { expect(adapter.requests).toHaveLength(2) })
    const child = ctx.agents.get(receipt.sessionId)!
    expect(observed.get('alice')).toEqual(['public', 'review'])
    expect(observed.get('bob')).toEqual(['public'])
    expect(ctx.tools.get('mcp__docs__ping', child)).toBeDefined()
    expect(ctx.tools.get('mcp__docs__ping', root)).toBeUndefined()
    expect(ctx.tools.get('mcp__docs__ping', ctx.agents.get(peer.sessionId))).toBeUndefined()
    const definition = await ctx.skills.get('review', { scope: child })
    expect(definition?.content).toContain('private checklist')
    expect(definition?.resourceBase?.kind).toBe('directory')
    const resourceBase = definition?.resourceBase
    if (resourceBase?.kind !== 'directory') throw new Error('Private skill directory was not mounted')
    const resourcePath = resourceBase.path
    expect(JSON.stringify([root.session.snapshotEvents(), child.session.snapshotEvents()])).not.toContain('first-private-token')
    expect(endpoint.authorization.every(value => value === 'Bearer first-private-token')).toBe(true)
    await ctx.teamWorkspace.stop(root)
    await vi.waitFor(() => { expect(ctx.agents.get(receipt.sessionId)).toBeUndefined() })
    await expect(access(resourcePath)).rejects.toMatchObject({ code: 'ENOENT' })
    await ctx.sessions.flush(root.session)
    await close(ctx)
    const restored = await stack(dir, ['hang'])
    await restored.ctx.plugin(Skills)
    await restored.ctx.plugin(TestCredentials)
    const rotatedCredentials = restored.ctx.credentials as TestCredentials
    rotatedCredentials.values.set('MEMBER_TOKEN', 'rotated-private-token')
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try {
      const resumed = await restored.ctx.teamWorkspace.dispatch(handle.agent, { ...request, requestId: 'inspect-again' })
      expect(resumed.sessionId).toBe(receipt.sessionId)
      await vi.waitFor(() => { expect(restored.adapter.requests).toHaveLength(1) })
      const resumedChild = restored.ctx.agents.get(resumed.sessionId)!
      expect((await restored.ctx.skills.get('review', { scope: resumedChild }))?.content).toContain('private checklist')
      expect(restored.ctx.tools.get('mcp__docs__ping', resumedChild)).toBeDefined()
      expect(endpoint.authorization).toContain('Bearer rotated-private-token')
      expect(resumedChild.session.snapshotEvents().filter(event => event.type === 'workspace-team/capabilities' && event.data.sessionId === resumedChild.id)).toHaveLength(1)
    } finally { await handle.dispose() }
  })

  it('does not deliver a model request when a private MCP credential cannot resolve', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-member-resource-failure-'))
    storageRoots.push(dir)
    const { ctx, adapter } = await stack(dir)
    await ctx.plugin(TestCredentials)
    const alice = { ...member('alice'), capabilities: { skills: [], mcp: [{ name: 'docs', enabled: true,
      transport: 'streamable-http' as const, command: '', args: [], env: '{}', cwd: '', url: 'https://example.invalid/mcp',
      headers: '{"Authorization":"Bearer ${credential:MISSING_TOKEN}"}', timeoutMs: 1000 }] } }
    const root = await ctx.agentLoop.create(SessionId('failure-lead'), { provider: 'mock', model: 'lead' })
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    await expect(ctx.teamWorkspace.dispatch(root, { memberId: alice.id, requestId: 'private', phase: 'planning',
      subject: 'Inspect', description: 'Inspect designs' })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_DELIVERY_UNCONFIRMED' })
    expect(adapter.requests).toEqual([])
    expect(ctx.teamWorkspace.getState(root).members[0]?.recoveryRequestId).toBe('private')
    expect(ctx.agents.list()).toEqual([root])
  })

  it('exposes only cataloged Sessions as started and permits editing an unstarted member with a waiting task', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-role-team-not-started-'))
    storageRoots.push(dir)
    const { ctx, adapter } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('root'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    const blocker = await ctx.agentTeams.createTask(root, {
      subject: 'Read spec',
      description: 'Check the initial requirements',
    })
    const request: DispatchTeamRequest = {
      requestId: 'review',
      memberId: alice.id,
      phase: 'planning',
      subject: 'Review',
      description: 'Review the spec',
      blockedBy: [blocker.id],
    }
    await expect(ctx.teamWorkspace.dispatch(root, request)).rejects.toMatchObject({
      code: 'TEAM_WORKSPACE_TASK_BLOCKED',
    })
    const waiting = ctx.teamWorkspace.getState(root)
    expect(waiting.members[0]?.started).toBeUndefined()
    expect(await ctx.subagents.listDescendants(root.id)).toEqual([])
    await ctx.teamWorkspace.configure(root, {
      expectedRevision: waiting.revision,
      enabled: true,
      members: [{ ...alice, model: member('bob').model }],
    })
    const claimed = await ctx.agentTeams.updateTask(root, {
      taskId: blocker.id,
      expectedRevision: 1,
      action: 'claim',
    })
    await ctx.agentTeams.updateTask(root, {
      taskId: blocker.id,
      expectedRevision: claimed.revision,
      action: 'complete',
    })
    const accepted = await ctx.teamWorkspace.dispatch(root, request)
    expect(ctx.teamWorkspace.getState(root).members[0]).toMatchObject({
      sessionId: accepted.sessionId,
      started: true,
    })
    await vi.waitFor(() => {
      expect(adapter.requests.map(row => row.model)).toContain('bob')
    })
  })

  it(
    'resumes an interrupted owned assignment through a fresh browser prompt and denies peer and duplicate prompts',
    { timeout: 30000 },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'dsh-role-team-continue-'))
      storageRoots.push(dir)
      const { ctx } = await stack(dir)
      const worker = new MockAdapter(['hang', 'hang', 'hang', 'hang', 'hang'])
      vi.spyOn(worker, 'listModels').mockResolvedValue([{ provider: 'worker', id: 'alice', name: 'Alice' }])
      ctx.llm.registerAdapter(['worker'], worker)
      const root = await ctx.agentLoop.create(SessionId('root'), { provider: 'mock', model: 'lead' })
      const alice = { ...member('alice'), model: { provider: 'worker', model: 'alice' } }
      const config = await ctx.teamWorkspace.configure(root, {
        expectedRevision: 0,
        enabled: true,
        members: [alice],
      })
      const proposed = await ctx.teamWorkspace.requestReview(root, {
        expectedRevision: config.revision,
        content: 'Implement reviewed work',
      })
      await ctx.teamWorkspace.decideReview(root, {
        expectedRevision: proposed.revision,
        reviewRevision: 1,
        decision: 'approve',
      })
      await root.whenIdle()
      const request: DispatchTeamRequest = {
        requestId: 'implement',
        memberId: alice.id,
        phase: 'execution',
        reviewRevision: 1,
        subject: 'Implement',
        description: 'Implement the spec',
      }
      const receipt = await ctx.teamWorkspace.dispatch(root, request)
      const signal = new AbortController().signal
      const checkTurn = async (count: number, authorized: boolean) => {
        await vi.waitFor(() => {
          expect(worker.requests.length).toBe(count)
        })
        const child = ctx.agents.get(receipt.sessionId)!
        expect(ctx.teamWorkspace.canExecute(child)).toBe(authorized)
        ctx.subagents.interrupt(receipt.sessionId, { kind: 'user' })
        await vi.waitFor(() => {
          expect(ctx.agents.get(receipt.sessionId)).toBeUndefined()
        })
      }
      const human = (id: string) =>
        ctx.subagents.prompt(
          {
            childSessionId: receipt.sessionId,
            requestId: brandString<Parameters<typeof ctx.subagents.prompt>[0]['requestId']>(id),
            delivery: 'queue',
            content: [{ type: 'text', text: 'Continue the interrupted work' }],
          },
          signal,
        )
      await checkTurn(1, true)
      await ctx.subagents.sendMessage(root, receipt.sessionId, [{ type: 'text', text: 'Continue' }], {
        signal,
      })
      await checkTurn(2, false)
      await human('resume-one')
      await checkTurn(3, true)
      await human('resume-one')
      await checkTurn(4, false)
      await ctx.teamWorkspace.requestReview(root, {
        expectedRevision: ctx.teamWorkspace.getState(root).revision,
        content: 'Changed requirements',
      })
      await human('resume-two')
      await checkTurn(5, false)
      expect(await ctx.teamWorkspace.dispatch(root, request)).toEqual(receipt)
      expect(ctx.agentTeams.listTasks(root)).toHaveLength(1)
    },
  )
  it.each(['before-create', 'after-create', 'during-delivery'] as const)(
    'recovers the durable %s checkpoint without duplicating accepted work',
    { timeout: 20000 },
    async (checkpoint) => {
      const dir = await mkdtemp(join(tmpdir(), 'dsh-role-team-reservation-'))
      storageRoots.push(dir)
      const first = await stack(dir)
      const root = await first.ctx.agentLoop.create(SessionId('lead'), { provider: 'mock', model: 'lead' })
      const alice = member('alice')
      await first.ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
      const request: DispatchTeamRequest = {
        memberId: alice.id,
        requestId: 'recover',
        phase: 'planning',
        subject: 'Plan',
        description: 'Record the request',
      }
      const sessionId = SessionId('reserved-child')
      root.session.append('workspace-team/assignment', { request, sessionId, status: 'reserved' })
      if (checkpoint !== 'before-create') {
        const task = await first.ctx.agentTeams.createTask(root, request)
        if (checkpoint === 'during-delivery')
          root.session.append('workspace-team/assignment', {
            request,
            sessionId,
            taskId: task.id,
            status: 'delivering',
          })
      }
      await first.ctx.sessions.flush(root.session)
      await close(first.ctx)
      const second = await stack(dir)
      const handle = await second.ctx.agents.resume({
        resumeSessionId: root.id,
        agentOptions: { provider: 'mock', model: 'lead' },
      })
      try {
        const workspace = second.ctx.teamWorkspace
        if (checkpoint === 'before-create') {
          const receipt = await workspace.dispatch(handle.agent, request)
          expect(receipt.sessionId).toBe(sessionId)
          expect(await workspace.dispatch(handle.agent, request)).toEqual(receipt)
        } else {
          await expect(workspace.dispatch(handle.agent, request)).rejects.toMatchObject({
            code: 'TEAM_WORKSPACE_DELIVERY_UNCONFIRMED',
          })
          const view = workspace.getState(handle.agent)
          expect(view.members[0]?.recoveryRequestId).toBe(request.requestId)
          await expect(
            workspace.releaseAssignment(handle.agent, {
              expectedRevision: view.revision - 1,
              requestId: request.requestId,
            }),
          ).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
          await workspace.releaseAssignment(handle.agent, {
            expectedRevision: view.revision,
            requestId: request.requestId,
          })
          await expect(workspace.dispatch(handle.agent, request)).rejects.toMatchObject({
            code: 'TEAM_WORKSPACE_REQUEST_RETIRED',
          })
          expect(second.adapter.requests.length).toBe(0)
        }
        expect(second.ctx.agentTeams.listTasks(handle.agent)).toHaveLength(1)
      } finally {
        await handle.dispose()
      }
    },
  )

  it(
    'keeps execution out of a running planning turn and retains its waiting task',
    { timeout: 20000 },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'dsh-role-team-busy-'))
      storageRoots.push(dir)
      const { ctx, adapter } = await stack(dir, [
        textResponse('Proceed'),
        'hang',
        ...Array.from({ length: 12 }, () => textResponse('Done')),
      ])
      const root = await ctx.agentLoop.create(SessionId('lead'), { provider: 'mock', model: 'lead' })
      const alice = member('alice')
      const config = await ctx.teamWorkspace.configure(root, {
        expectedRevision: 0,
        enabled: true,
        members: [alice],
      })
      const proposal = await ctx.teamWorkspace.requestReview(root, {
        expectedRevision: config.revision,
        content: 'Approved scope',
      })
      await ctx.teamWorkspace.decideReview(root, {
        expectedRevision: proposal.revision,
        reviewRevision: 1,
        decision: 'approve',
      })
      await root.whenIdle()
      const planning: DispatchTeamRequest = {
        memberId: alice.id,
        requestId: 'plan',
        phase: 'planning',
        subject: 'Plan',
        description: 'Analyze the goal',
      }
      const first = await ctx.teamWorkspace.dispatch(root, planning)
      await vi.waitFor(() => {
        expect(adapter.requests.map(req => req.model)).toContain('alice')
      })
      const child = ctx.agents.get(first.sessionId)!
      const execute: DispatchTeamRequest = {
        ...planning,
        phase: 'execution',
        reviewRevision: 1,
        requestId: 'build',
        blockedBy: [first.taskId],
      }
      await expect(ctx.teamWorkspace.dispatch(root, execute)).rejects.toMatchObject({
        code: 'TEAM_WORKSPACE_TASK_BLOCKED',
      })
      const blocked = ctx.agentTeams.listTasks(root).find(row => row.blockedBy.includes(first.taskId))!
      expect(blocked.ready).toBe(false)
      await ctx.agentTeams.updateTask(root, { taskId: first.taskId, expectedRevision: 2, action: 'complete' })
      await expect(ctx.teamWorkspace.dispatch(root, execute)).rejects.toMatchObject({
        code: 'TEAM_WORKSPACE_MEMBER_BUSY',
      })
      expect(ctx.teamWorkspace.canExecute(child)).toBe(false)
      await ctx.teamWorkspace.stop(root)
      await vi.waitFor(() => {
        expect(ctx.agents.get(first.sessionId)).toBeUndefined()
      })
      const receipt = await ctx.teamWorkspace.dispatch(root, execute)
      expect(receipt.taskId).toEqual(blocked.id)
      expect(ctx.agentTeams.listTasks(root)).toHaveLength(2)
    },
  )
  it('revokes execution on reassignment or completion and rejects unavailable configured models', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-role-team-owner-'))
    storageRoots.push(dir)
    const { ctx, adapter } = await stack(dir, [textResponse('Proceed'), 'hang', textResponse('Done')])
    const root = await ctx.agentLoop.create(SessionId('lead'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    await expect(
      ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [member('missing')] }),
    ).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_MODEL_UNAVAILABLE' })
    const roster = await ctx.teamWorkspace.configure(root, {
      expectedRevision: 0,
      enabled: true,
      members: [alice],
    })
    const proposed = await ctx.teamWorkspace.requestReview(root, {
      expectedRevision: roster.revision,
      content: 'Complete the approved work.',
    })
    await ctx.teamWorkspace.decideReview(root, {
      expectedRevision: proposed.revision,
      reviewRevision: 1,
      decision: 'approve',
    })
    await root.whenIdle()
    const receipt = await ctx.teamWorkspace.dispatch(root, {
      memberId: alice.id,
      requestId: 'execute',
      phase: 'execution',
      reviewRevision: 1,
      subject: 'Implement',
      description: 'Implement approved work',
    })
    await vi.waitFor(() => {
      expect(adapter.requests.map(request => request.model)).toContain('alice')
    })
    const child = ctx.agents.get(receipt.sessionId)!
    expect(ctx.teamWorkspace.canExecute(child)).toBe(true)
    const released = await ctx.agentTeams.updateTask(root, {
      taskId: receipt.taskId,
      expectedRevision: 2,
      action: 'reassign',
    })
    expect(ctx.teamWorkspace.canExecute(child)).toBe(false)
    const assigned = await ctx.agentTeams.updateTask(root, {
      taskId: receipt.taskId,
      expectedRevision: released.revision,
      action: 'reassign',
      owner: child.id,
    })
    expect(ctx.teamWorkspace.canExecute(child)).toBe(true)
    await ctx.agentTeams.updateTask(root, {
      taskId: receipt.taskId,
      expectedRevision: assigned.revision,
      action: 'complete',
    })
    expect(ctx.teamWorkspace.canExecute(child)).toBe(false)
    await ctx.teamWorkspace.stop(root)
  })
  it.each(['stop', 'unload'] as const)(
    'retains messages between two members when active work receives %s',
    { timeout: 30000 },
    async (stopMethod) => {
      const dir = await mkdtemp(join(tmpdir(), 'dsh-role-team-stop-'))
      storageRoots.push(dir)
      const reply: StreamChunk[] = [
        { type: 'block-start', index: 0, blockType: 'reasoning' },
        { type: 'reasoning-delta', index: 0, text: 'Private reasoning stays in the member Session.' },
        { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'Private reasoning stays in the member Session.' } },
        ...textResponse('Reply').map(chunk => 'index' in chunk ? { ...chunk, index: chunk.index + 1 } : chunk),
      ]
      const { ctx, adapter, workspaceFiber } = await stack(dir, [
        'hang',
        ...Array.from({ length: 12 }, () => reply),
      ])
      const root = await ctx.agentLoop.create(SessionId('lead'), { provider: 'mock', model: 'lead' })
      const sender = member('sender')
      const recipient = member('recipient')
      await ctx.teamWorkspace.configure(root, {
        expectedRevision: 0,
        enabled: true,
        members: [sender, recipient],
      })
      const request: DispatchTeamRequest = {
        memberId: sender.id,
        requestId: 'one',
        phase: 'planning',
        subject: 'Plan',
        description: 'Discuss details',
      }
      const first = await ctx.teamWorkspace.dispatch(root, request)
      const child = ctx.agents.get(first.sessionId)!
      await vi.waitFor(() => {
        expect(adapter.requests.map(item => item.model)).toContain('sender')
      })
      await expect(
        ctx.teamWorkspace.dispatch(child, { ...request, requestId: 'unauthorized' }),
      ).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ROOT_REQUIRED' })
      const second = await ctx.teamWorkspace.dispatch(root, {
        ...request,
        memberId: recipient.id,
        requestId: 'two',
      })
      await vi.waitFor(() => {
        expect(ctx.agents.get(second.sessionId)).toBeUndefined()
      })
      await ctx.subagents.sendMessage(
        child,
        second.sessionId,
        [{ type: 'text', text: 'Does the requirement include labels?' }],
        { signal: new AbortController().signal },
      )
      await vi.waitFor(() => {
        expect(ctx.agents.get(second.sessionId)).toBeUndefined()
      })
      const entries = []
      let page = await ctx.teamWorkspace.history(root, {})
      for (;;) {
        entries.push(...page.entries)
        if (!page.hasMore) break
        page = await ctx.teamWorkspace.history(root, { before: page.before })
      }
      expect(entries).toContainEqual(
        expect.objectContaining({
          kind: 'message',
          senderSessionId: first.sessionId,
          recipientSessionId: second.sessionId,
        }),
      )
      expect(
        entries.find(row => row.senderSessionId === first.sessionId && row.kind === 'message')?.text,
      ).toBe('Does the requirement include labels?')
      expect(entries).toContainEqual(expect.objectContaining({
        kind: 'message', senderSessionId: second.sessionId, text: 'Reply',
      }))
      expect(entries.some(row => row.kind === 'message' && row.text.includes('Workspace dispatch: '))).toBe(false)
      expect(entries.some(row => row.text.includes('Private reasoning'))).toBe(false)
      if (stopMethod === 'stop') await ctx.teamWorkspace.stop(root)
      else await workspaceFiber.dispose()
      await vi.waitFor(() => {
        expect(ctx.agents.get(first.sessionId)).toBeUndefined()
      })
      if (stopMethod === 'unload') {
        expect(ctx.get('teamWorkspace')).toBeUndefined()
        await ctx.plugin(Workspace)
      }
      expect(ctx.teamWorkspace.getState(root).members.map(row => row.sessionId)).toEqual([
        first.sessionId,
        second.sessionId,
      ])
    },
  )
  it(
    'preserves member Sessions, model routes, exact approval and assignment receipts across restart',
    { timeout: 45000 },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'dsh-role-team-'))
      storageRoots.push(dir)
      const { ctx, adapter } = await stack(dir)
      const root = await ctx.agentLoop.create(SessionId('coordinator'), {
        provider: 'mock',
        model: 'coordinator',
      })
      const members = [member('alice'), member('bob')]
      await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members })
      const request: DispatchTeamRequest = {
        memberId: members[0]!.id,
        requestId: 'analyze',
        subject: 'Analyze',
        description: 'Collect requirements',
        phase: 'planning',
      }
      await expect(
        ctx.teamWorkspace.dispatch(root, { ...request, phase: 'execution', reviewRevision: 1 }),
      ).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
      const [first, repeated] = await Promise.all([
        ctx.teamWorkspace.dispatch(root, request),
        ctx.teamWorkspace.dispatch(root, request),
      ])
      expect(repeated).toEqual(first)
      const second = await ctx.teamWorkspace.dispatch(root, {
        ...request,
        memberId: members[1]!.id,
        requestId: 'cross-check',
      })
      expect(second.sessionId).not.toBe(first.sessionId)
      await vi.waitFor(() => {
        expect(adapter.requests.map(req => req.model)).toEqual(expect.arrayContaining(['alice', 'bob']))
      })
      const proposed = await ctx.teamWorkspace.requestReview(root, {
        expectedRevision: ctx.teamWorkspace.getState(root).revision,
        content: 'Deliver the reviewed design.',
      })
      const decide = { expectedRevision: proposed.revision, reviewRevision: 1, decision: 'approve' as const }
      const decisions = await Promise.allSettled([
        ctx.teamWorkspace.decideReview(root, decide),
        ctx.teamWorkspace.decideReview(root, decide),
      ])
      expect(decisions.map(result => result.status)).toEqual(['fulfilled', 'rejected'])
      const execute = { ...request, phase: 'execution' as const, requestId: 'deliver', reviewRevision: 1 }
      const delivery = await ctx.teamWorkspace.dispatch(root, execute)
      expect(delivery.sessionId).toBe(first.sessionId)
      await vi.waitFor(
        () => {
          expect(ctx.agents.get(first.sessionId)).toBeUndefined()
        },
        { timeout: 5000 },
      )
      await root.whenIdle()
      const history = await ctx.teamWorkspace.history(root, {})
      const entries = [...history.entries]
      let page = history
      while (page.hasMore) {
        page = await ctx.teamWorkspace.history(root, { before: page.before })
        entries.push(...page.entries)
      }
      expect(entries).toContainEqual(
        expect.objectContaining({
          kind: 'assignment',
          recipientSessionId: first.sessionId,
        }),
      )
      expect(new Set(entries.map(row => row.sourceSessionId + '/' + String(row.seq))).size).toBe(
        entries.length,
      )
      const saved = ctx.teamWorkspace.getState(root)
      const rootId = root.id
      await ctx.sessions.flush(root.session)
      await close(ctx)
      const restored = await stack(dir)
      const handle = await restored.ctx.agents.resume({
        resumeSessionId: rootId,
        agentOptions: { provider: 'mock', model: 'coordinator' },
      })
      try {
        expect(restored.ctx.teamWorkspace.getState(handle.agent)).toEqual(saved)
        expect(await restored.ctx.teamWorkspace.dispatch(handle.agent, execute)).toEqual(delivery)
        expect(restored.ctx.agentTeams.listTasks(handle.agent)).toHaveLength(3)
        const newer = await restored.ctx.teamWorkspace.requestReview(handle.agent, {
          expectedRevision: saved.revision,
          content: 'Revised delivery.',
        })
        expect(newer.review).toMatchObject({ revision: 2, status: 'pending' })
        await expect(
          restored.ctx.teamWorkspace.dispatch(handle.agent, { ...execute, requestId: 'stale' }),
        ).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
        expect(restored.adapter.requests).toHaveLength(0)
      } finally {
        await handle.dispose()
      }
    },
  )
})
