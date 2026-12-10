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
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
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
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import { zipSync, strToU8 } from 'fflate/browser'
import { TestCredentials } from '../../../mcp/mcp-client/tests/credential-fixture.ts'
import { startHttpMcpFixture, type HttpMcpFixture } from '../../../mcp/mcp-client/tests/http-fixture.ts'
import { maxTokensResponse, MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountWorkingDirectoryFixture } from '../../../subagent/subagent/tests/working-directory-fixture.ts'
import { TestSessionQuery } from '../../agent-team/tests/test-session-query.ts'
import Workspace from '../src/index.ts'
import type { DispatchTeamRequest, RequestTeamReview, TeamCompanyProfileSettings, TeamDepartmentId, TeamMemberId, TeamWorkflowInstanceId } from '../src/types.ts'
import { importSkill } from '../src/skill-bundle.ts'
import { normalizeTeamProfileDefaults } from '../src/profile-composition.ts'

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

/** Wait for both the member settlement and the coordinator's response before changing the board. */
const dispatchAndSettle = async (ctx: Context, root: Agent, request: DispatchTeamRequest) => {
  const ended = Promise.withResolvers<undefined>()
  const off = ctx.on('subagent/end', (info) => {
    const member = ctx.teamWorkspace.getState(root).members.find(row => row.id === request.memberId)
    if (info.parentSessionId === root.id && info.id === member?.sessionId) ended.resolve(undefined)
  }, { global: true })
  try {
    const receipt = await ctx.teamWorkspace.dispatch(root, request)
    await ended.promise
    await root.whenIdle()
    return receipt
  } finally { off() }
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
  profile?: TeamCompanyProfileSettings,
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
  const workspaceFiber = await ctx.plugin(Workspace, { historyWindow: 16, ...profile })
  const adapter = new MockAdapter(script)
  vi.spyOn(adapter, 'listModels').mockImplementation(provider =>
    Promise.resolve(['alice', 'bob', 'sender', 'recipient'].map(id => ({ provider, id, name: id }))),
  )
  ctx.llm.registerAdapter(['mock'], adapter)
  return { ctx, adapter, workspaceFiber }
}

const runningReport = async (reviewRequired = false) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-workflow-sync-'))
  storageRoots.push(dir)
  const { ctx, workspaceFiber } = await stack(dir)
  const root = await ctx.agentLoop.create(SessionId('workflow-sync'), { provider: 'mock', model: 'lead' })
  const alice = member('alice')
  const config = await ctx.teamWorkspace.configure(root, { enabled: true, expectedRevision: 0, members: [alice] })
  const proposal = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: config.revision, id: 'report',
    name: 'Report', version: 1, graph: { nodes: [{ id: 'start', name: 'Start', kind: 'start' },
      { id: 'report', name: 'Report', kind: 'agent', reviewRequired },
      { id: 'end', name: 'End', kind: 'end' }], edges: [{ id: 'a', from: 'start', to: 'report' }, { id: 'b', from: 'report', to: 'end' }] } })
  const instanceId = proposal.workflow!.id
  await ctx.teamWorkspace.startWorkflow(root, { instanceId, expectedRevision: proposal.revision })
  await root.whenIdle()
  const request = { memberId: alice.id, phase: 'execution' as const, requestId: 'report', reviewRevision: 1,
    subject: 'Report', description: 'Prepare report', workflow: { instanceId, attempt: 1, nodeId: 'report' } }
  return { ctx, workspaceFiber, root, request, instanceId, dir }
}

describe('role team recovery', () => {
  it('adopts empty global directories consistently while preserving an explicit empty organization', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-empty-defaults-'))
    const manualDir = await mkdtemp(join(tmpdir(), 'dsh-company-empty-manual-'))
    storageRoots.push(dir, manualDir)
    const profile: TeamCompanyProfileSettings = { enabled: true, members: [member('alice')],
      company: { instructions: 'Company guidance' }, manager: {}, departments: [], templates: [] }
    const automatic = await stack(dir, undefined, profile)
    const root = await automatic.ctx.agentLoop.create(SessionId('empty-auto'), { provider: 'mock', model: 'lead' })
    const accepted = automatic.ctx.teamWorkspace.getState(root)
    const manual = await stack(manualDir)
    const target = await manual.ctx.agentLoop.create(SessionId('empty-global-copy'), { provider: 'mock', model: 'lead' })
    const adopted = await manual.ctx.teamWorkspace.configure(target, { expectedRevision: 0,
      ...normalizeTeamProfileDefaults(profile) })
    expect(adopted.members).toEqual(accepted.members)
    expect(adopted.departments).toBe(accepted.departments)
    expect(adopted.templates).toBe(accepted.templates)
    await expect(manual.ctx.teamWorkspace.configure(target, { expectedRevision: adopted.revision,
      enabled: true, members: adopted.members })).resolves.toMatchObject({ enabled: true })

    const explicit = await manual.ctx.agentLoop.create(SessionId('explicit-empty-directory'), { provider: 'mock', model: 'lead' })
    const established = await manual.ctx.teamWorkspace.configure(explicit, { expectedRevision: 0, ...profile })
    expect(established.departments).toEqual([])
    await expect(manual.ctx.teamWorkspace.configure(explicit, { expectedRevision: established.revision,
      enabled: true, members: established.members })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_INVALID_ROSTER' })
  })

  it('adopts the same company profile at startup and explicit configuration and retains accepted resources after edits and resume', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-profile-'))
    const manualDir = await mkdtemp(join(tmpdir(), 'dsh-company-profile-manual-'))
    storageRoots.push(dir, manualDir)
    const finance = brandString<TeamDepartmentId>('finance')
    const service = brandString<TeamDepartmentId>('service')
    const alice = { ...member('alice'), departmentId: finance }
    const bob = { ...member('bob'), departmentId: service }
    const profile: TeamCompanyProfileSettings = {
      enabled: true, members: [alice, bob],
      manager: { instructions: 'Coordinate the configured departments.' },
      departments: [
        { id: finance, name: 'Finance', responsibilities: 'Accounts', leaderMemberId: alice.id },
        { id: service, name: 'Service', responsibilities: 'Customer questions', leaderMemberId: bob.id },
      ],
      company: { instructions: 'Use documented evidence.', knowledge: 'Public operating references.' },
      departmentProfiles: [{
        departmentId: finance, instructions: 'Reconcile the invoices.', knowledge: 'Finance reference.',
        acceptanceCriteria: 'Totals match the supporting documents.',
        capabilities: { skills: [], mcp: [{ name: 'ledger', enabled: false, transport: 'stdio',
          command: '', args: [], env: '{}', cwd: '', url: '', headers: '{}', timeoutMs: 1000 }] },
      }],
    }
    const { ctx, workspaceFiber } = await stack(dir, undefined, profile)
    const root = await ctx.agentLoop.create(SessionId('profile-root'), { provider: 'mock', model: 'lead' })
    const initial = ctx.teamWorkspace.getState(root)
    expect(initial.manager?.instructions).toContain('Use documented evidence.')
    expect(initial.members[0]?.instructions).toContain('Finance reference.')
    expect(initial.members[1]?.instructions).toContain('Use documented evidence.')
    expect(initial.members[1]?.instructions).not.toContain('Finance reference.')
    expect(initial.members.map(row => row.model)).toEqual([alice.model, bob.model])
    expect(initial.departments?.[0]?.responsibilities).toContain('Totals match the supporting documents.')
    expect(initial.departments?.[0]).not.toHaveProperty('capabilities')
    expect(initial).not.toHaveProperty('company')
    expect(initial).not.toHaveProperty('departmentProfiles')
    const manual = await stack(manualDir)
    const manualRoot = await manual.ctx.agentLoop.create(SessionId('manual-profile-root'), { provider: 'mock', model: 'lead' })
    const configured = await manual.ctx.teamWorkspace.configure(manualRoot, { ...profile, expectedRevision: 0 })
    expect(configured.members).toEqual(initial.members)
    expect(configured.manager).toEqual(initial.manager)
    expect(configured.departments).toEqual(initial.departments)

    const receipt = await dispatchAndSettle(ctx, root, { memberId: alice.id, requestId: 'accounts',
      phase: 'planning', subject: 'Accounts check', description: 'Inspect the recorded evidence.' })
    using observed = await ctx.sessionQuery.observeSession(receipt.sessionId, { projectionMode: 'none' })
    const snapshot = [...observed.events].find(event => event.type === 'workspace-team/capabilities')
    expect(snapshot?.data).toMatchObject({ memberId: alice.id, capabilities: profile.departmentProfiles?.[0]?.capabilities })
    const accepted = ctx.teamWorkspace.getState(root)
    await workspaceFiber.update({ ...profile, company: { instructions: 'Use the replacement company guidance.' } })
    expect(ctx.teamWorkspace.getState(root)).toEqual(accepted)
    const futureRoot = await ctx.agentLoop.create(SessionId('future-profile-root'), { provider: 'mock', model: 'lead' })
    expect(ctx.teamWorkspace.getState(futureRoot).members[0]?.instructions).toContain('Use the replacement company guidance.')
    await close(ctx)
    const restored = await stack(dir, undefined, { ...profile, company: { instructions: 'Use the replacement company guidance.' } })
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try {
      expect(restored.ctx.teamWorkspace.getState(handle.agent)).toEqual(accepted)
    } finally { await handle.dispose() }
  })

  it('rejects malformed company settings and composed instruction overflow before changing the active profile', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-invalid-profile-'))
    storageRoots.push(dir)
    const { ctx, workspaceFiber } = await stack(dir)
    for (const company of [true, 0, '', []])
      expect(() => workspaceFiber.update({ company })).toThrow(/Invalid global role team roster/u)
    expect(() => workspaceFiber.update({ enabled: true, members: [member('alice')],
      company: { instructions: 'x'.repeat(16384) } }))
      .toThrow(/Invalid global role team roster.*members\.0\.instructions/u)
    const root = await ctx.agentLoop.create(SessionId('invalid-profile-root'), { provider: 'mock', model: 'lead' })
    expect(ctx.teamWorkspace.getState(root).members).toEqual([])
  })

  it('admits profile avatars and restricts attachment reads to the profile and recorded Session', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-team-avatar-'))
    storageRoots.push(dir)
    const { ctx, workspaceFiber } = await stack(dir)
    await ctx.plugin(LocalAttachmentStore, { dshHome: dir })
    const signal = new AbortController().signal
    const png = {
      mediaType: 'image/png' as const,
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC',
    }
    await expect(ctx.teamWorkspace.uploadAvatar(png, signal))
      .rejects.toMatchObject({ code: 'team-workspace/avatar-read-only' })
    ctx.provide('settings', { writable: true } as never)
    const alice = member('alice')
    const outsideUpload = await ctx.attachments.saveImage({ mediaType: png.mediaType, data: Buffer.from(png.data, 'base64') })
    expect(() => workspaceFiber.update({ enabled: true, members: [alice], manager: { avatar: outsideUpload } }))
      .toThrow('Avatar reference was not admitted by this profile')
    await expect(ctx.teamWorkspace.uploadAvatar({ ...png, mediaType: 'image/jpeg' }, signal))
      .rejects.toMatchObject({ code: 'team-workspace/invalid-avatar' })
    const avatar = await ctx.teamWorkspace.uploadAvatar(png, signal)
    expect(avatar).toMatchObject({ mediaType: 'image/png', width: 1, height: 1 })
    expect(avatar.attachmentId).toBe(outsideUpload.attachmentId)
    const profile = { enabled: true, members: [alice], manager: { avatar } }
    expect(() => workspaceFiber.update({ ...profile, manager: { avatar: { ...avatar, width: 2 } } }))
      .toThrow('Avatar reference was not admitted by this profile')
    await expect(ctx.teamWorkspace.readAvatar(avatar.attachmentId, signal))
      .rejects.toMatchObject({ code: 'team-workspace/avatar-not-found' })
    await workspaceFiber.update(profile)
    const expected = { data: (await ctx.attachments.readImage(avatar)).data }
    await expect(ctx.teamWorkspace.readAvatar(avatar.attachmentId, signal)).resolves.toEqual(expected)
    const recorded = await ctx.agentLoop.create(SessionId('recorded-avatar'), { provider: 'mock', model: 'lead' })
    await workspaceFiber.update({ enabled: false, members: [], manager: {} })
    const unrelated = await ctx.agentLoop.create(SessionId('unrelated-avatar'), { provider: 'mock', model: 'lead' })
    await expect(ctx.teamWorkspace.readAvatar(avatar.attachmentId, signal))
      .rejects.toMatchObject({ code: 'team-workspace/avatar-not-found' })
    await expect(ctx.teamWorkspace.readSessionAvatar(unrelated.id, avatar.attachmentId, signal))
      .rejects.toMatchObject({ code: 'team-workspace/avatar-not-found' })
    await expect(ctx.teamWorkspace.readSessionAvatar(recorded.id, avatar.attachmentId, signal)).resolves.toEqual(expected)
    await close(ctx)
    const reopened = await stack(dir, undefined, profile)
    await reopened.ctx.plugin(LocalAttachmentStore, { dshHome: dir })
    await expect(reopened.ctx.teamWorkspace.readAvatar(avatar.attachmentId, signal)).resolves.toEqual(expected)
    await expect(reopened.ctx.teamWorkspace.readSessionAvatar(recorded.id, avatar.attachmentId, signal)).resolves.toEqual(expected)
  })

  it('records profile departments in new roots and delivers accepted responsibilities to employees', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-departments-'))
    storageRoots.push(dir)
    const department = { id: brandString<TeamDepartmentId>('finance'), name: 'Finance', responsibilities: 'Reconcile invoices' }
    const alice = { ...member('alice'), departmentId: department.id }
    const bob = { ...member('bob'), departmentId: department.id }
    const unassigned = member('sender')
    const profile = { enabled: true, departments: [department], members: [alice, bob, unassigned] }
    const { ctx, workspaceFiber } = await stack(dir, undefined, profile)
    const root = await ctx.agentLoop.create(SessionId('company-lead'), { provider: 'mock', model: 'lead' })
    const accepted = ctx.teamWorkspace.getState(root)
    expect(accepted.departments).toEqual([department])
    expect(accepted.members.map(row => row.departmentId)).toEqual([department.id, department.id, undefined])
    expect(root.session.snapshotEvents().filter(event => event.type === 'workspace-team/organization').map(event => event.data))
      .toEqual([profile])

    const updated = { ...profile, departments: [{ ...department, name: 'Accounting', responsibilities: 'Close the books' }] }
    expect(() => workspaceFiber.update({ ...profile, departments: [], members: [unassigned, { ...bob, enabled: false }] }))
      .toThrow('Employees must reference a configured department')
    await workspaceFiber.update({ historyWindow: 16, ...updated })
    expect(ctx.teamWorkspace.getState(root)).toEqual(accepted)
    const next = await ctx.agentLoop.create(SessionId('company-next'), { provider: 'mock', model: 'lead' })
    expect(ctx.teamWorkspace.getState(next).departments).toEqual(updated.departments)
    await expect(ctx.teamWorkspace.configure(root, { expectedRevision: accepted.revision - 1, ...updated }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
    await expect(ctx.teamWorkspace.configure(root, { expectedRevision: accepted.revision, enabled: true, members: [member('alice')] }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_INVALID_ROSTER' })

    await expect(ctx.teamWorkspace.dispatch(root, { memberId:alice.id,requestId:'unled',
      subject:'Research invoices',description:'Assign finance',phase:'planning' })).rejects.toMatchObject({ code:'TEAM_WORKSPACE_DEPARTMENT_HEAD_REQUIRED' })
    const headed = { ...department,leaderMemberId:alice.id }
    await ctx.teamWorkspace.configure(root,{ ...profile, expectedRevision:accepted.revision,departments:[headed] })
    const receipt = await ctx.teamWorkspace.dispatch(root, { memberId: alice.id, requestId: 'invoice-research',
      subject: 'Research invoices', description: 'Check which invoices have matching purchase orders', phase: 'planning' })
    await vi.waitFor(() => { expect(ctx.agents.get(receipt.sessionId)).toBeUndefined() })
    const stored = await ctx.sessionPersistence.open(receipt.sessionId, 'read')
    try {
      const { events } = await stored.read()
      const assignment = events.flatMap(event => event.type === 'user/message' ? event.data.content : [])
        .find(block => block.type === 'text' && block.text.startsWith('{"member":'))
      expect(assignment?.type === 'text' && JSON.parse(assignment.text)).toMatchObject({ department:headed })
    } finally { await stored.close() }
    const after = ctx.teamWorkspace.getState(root)
    await expect(ctx.teamWorkspace.configure(root, { expectedRevision: after.revision, ...updated }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_MEMBER_STARTED' })
    const checkpoint = ctx.sessionProjections.checkpoint(root.session).teamWorkspace!
    const { snapshot } = ctx.sessionProjections.restore({ teamWorkspace: { ...checkpoint, ver: 5, val: {} } },
      root.session.snapshotEvents(), SessionLogOffset(0), root.session.header, root.session.firstLiveSeq)
    expect(snapshot.values.teamWorkspace).toEqual(after)
    await ctx.sessions.flush(root.session)
    await close(ctx)

    const restored = await stack(dir, undefined, updated)
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try { expect(restored.ctx.teamWorkspace.getState(handle.agent)).toEqual(after) }
    finally { await handle.dispose() }
  })

  it('brokers planning delegation only for the entered head assignment and revokes new dispatch on handover', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-head-'))
    storageRoots.push(dir)
    const { ctx, adapter } = await stack(dir, ['hang', textResponse('Department analysis')])
    const root = await ctx.agentLoop.create(SessionId('head-root'), { provider: 'mock', model: 'lead' })
    const finance = brandString<TeamDepartmentId>('finance')
    const alice = { ...member('alice'), departmentId: finance }
    const bob = { ...member('bob'), departmentId: finance }
    const outsider = member('sender')
    const department = { id: finance, name: 'Finance', responsibilities: 'Analyze invoices', leaderMemberId: alice.id }
    const config = { enabled: true, members: [alice, bob, outsider], departments: [department], manager: { name: 'General manager', instructions: 'Review objectives' } }
    await ctx.teamWorkspace.configure(root, { ...config, expectedRevision: 0 })
    const request = {
      memberId: alice.id, requestId: 'department-task', phase: 'planning' as const, subject: 'Analyze', description: 'Analyze invoices',
      writeScopes: ['reports'],
    }
    const receipt = await ctx.teamWorkspace.dispatch(root, request)
    await vi.waitFor(() => { expect(adapter.requests.some(r => r.model === 'alice')).toBe(true) })
    const caller = ctx.agents.get(receipt.sessionId)!
    expect(ctx.teamWorkspace.canExecute(caller)).toBe(false)
    const sub = { ...request, parentTaskId: receipt.taskId, memberId: bob.id, requestId: 'assistant-task', writeScopes: ['reports/quarter'] }
    for (const bad of [{ memberId: outsider.id }, { writeScopes: ['reports/../secret'] }, { phase: 'execution' as const }, { reviewRevision: 7 },
      { parentTaskId: brandString<typeof receipt.taskId>('fake') }]) {
      await expect(ctx.teamWorkspace.dispatch(caller, { ...sub, ...bad })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_DELEGATION_DENIED' })
    }
    const accepted = await ctx.teamWorkspace.dispatch(caller, sub)
    expect(root.session.snapshotEvents().findLast(e => e.type === 'workspace-team/assignment')?.data)
      .toMatchObject({ delegatedBy: caller.id, request: { parentTaskId: receipt.taskId }, taskId: accepted.taskId })
    await ctx.teamWorkspace.configure(root, {
      ...config, expectedRevision: ctx.teamWorkspace.getState(root).revision,
      departments: [{ ...department, leaderMemberId: bob.id }],
    })
    expect(await ctx.teamWorkspace.dispatch(caller, sub)).toEqual(accepted)
    await expect(ctx.teamWorkspace.dispatch(caller, { ...sub, requestId: 'after-handover' })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ROOT_REQUIRED' })
    const transfer = { ...request, memberId:bob.id, requestId:'head-handover', handoverFromTaskId:receipt.taskId }
    await expect(ctx.teamWorkspace.dispatch(root,transfer)).rejects.toMatchObject({ code:'TEAM_WORKSPACE_WORKFLOW_BUSY' })
    await ctx.teamWorkspace.stop(root)
    await vi.waitFor(() => {
      expect(ctx.agents.get(receipt.sessionId)).toBeUndefined()
      expect(ctx.agents.get(accepted.sessionId)).toBeUndefined()
    })
    for (const task of [receipt,accepted]) {
      const current = ctx.agentTeams.getTask(root,task.taskId)
      await ctx.agentTeams.updateTask(root,{ taskId:task.taskId,expectedRevision:current.revision,action:'delete' })
    }
    const transferred = await ctx.teamWorkspace.dispatch(root,transfer)
    expect(transferred.memberId).toBe(bob.id)
    expect(ctx.agentTeams.getTask(root,receipt.taskId).status).toBe('deleted')
    await vi.waitFor(() =>{  expect(ctx.agents.get(transferred.sessionId)).toBeUndefined() })
  })

  it.each(['member', 'review', 'coordinator', 'resume', 'unload', 'reopen', 'member flush failure'] as const)('reconciles task evidence at %s without an advance request', async (trigger) => {
    const { ctx, workspaceFiber, root, request, instanceId, dir } = await runningReport(trigger === 'review')
    const entered = Promise.withResolvers<undefined>()
    const releaseMember = Promise.withResolvers<undefined>()
    const releaseRoot = Promise.withResolvers<undefined>()
    ctx.on('agent/turn-stopping', async ({ agent }) => {
      if (agent === root) await releaseRoot.promise
      else { entered.resolve(undefined); await releaseMember.promise }
    }, { global: true, prepend: true })
    const ended = Promise.withResolvers<undefined>()
    ctx.on('subagent/end', () => { ended.resolve(undefined) }, { global: true })
    try {
      const receipt = await ctx.teamWorkspace.dispatch(root, request)
      await entered.promise
      const complete = () => ctx.agentTeams.updateTask(root, { taskId: receipt.taskId,
        expectedRevision: ctx.agentTeams.getTask(root, receipt.taskId).revision, action: 'complete' })
      if (trigger === 'member flush failure') {
        await complete()
        const failed = Promise.withResolvers<undefined>()
        const flush = ctx.sessions.flush.bind(ctx.sessions)
        const spy = vi.spyOn(ctx.sessions, 'flush').mockImplementation(async (session) => {
          if (session === root.session && session.snapshotEvents().at(-1)?.type === 'workspace-team/process-prepared') {
            failed.resolve(undefined)
            throw new Error('Member progress checkpoint unavailable')
          }
          return flush(session)
        })
        const visible = ctx.teamWorkspace.getState(root)
        try {
          releaseMember.resolve(undefined)
          await failed.promise
          expect(ctx.sessionProjections.snapshot(root.session, ['teamWorkspace']).values.teamWorkspace).toEqual(visible)
        } finally { spy.mockRestore() }
        const retried = await ctx.teamWorkspace.advanceWorkflow(root, { instanceId, attempt: 1, expectedRevision: visible.revision })
        expect(retried.workflow?.status).toBe('completed')
        return
      }
      if (trigger === 'unload') {
        const observing = Promise.withResolvers<undefined>()
        const releaseObservation = Promise.withResolvers<undefined>()
        const original = ctx.sessionQuery.observeSession.bind(ctx.sessionQuery)
        const spy = vi.spyOn(ctx.sessionQuery, 'observeSession').mockImplementation(async (id, options) => {
          if (id === receipt.sessionId) {
            observing.resolve(undefined)
            const signal = options?.signal
            if (!signal) throw new Error('Evidence read must carry its owner signal')
            signal.addEventListener('abort', () => { releaseObservation.resolve(undefined) }, { once: true })
            await releaseObservation.promise
            signal.throwIfAborted()
          }
          return original(id, options)
        })
        try {
          await complete()
          releaseMember.resolve(undefined)
          await observing.promise
          await workspaceFiber.dispose()
          const progress = root.session.snapshotEvents().filter(event => event.type === 'workspace-team/process').at(-1)
          expect(progress?.data.status).toBe('running')
        } finally { releaseObservation.resolve(undefined); spy.mockRestore() }
        return
      }
      const early = trigger === 'member' || trigger === 'review'
      if (early) await complete()
      releaseMember.resolve(undefined)
      await ended.promise
      // A duplicate dispatch drains the root queue after the settlement listener.
      expect(await ctx.teamWorkspace.dispatch(root, request)).toEqual(receipt)
      if (trigger === 'review') {
        expect(ctx.teamWorkspace.getState(root).workflow).toMatchObject({ status: 'running', nodes: [
          { status: 'completed' }, { status: 'ready', evidence: 'Acknowledged', reviewTasks: [
            { taskId: receipt.taskId, revision: ctx.agentTeams.getTask(root, receipt.taskId).revision },
          ] }, { status: 'waiting' },
        ] })
        return
      }
      if (trigger === 'member') {
        expect(ctx.teamWorkspace.getState(root).workflow?.status).toBe('completed')
        return
      }
      expect(ctx.teamWorkspace.getState(root).workflow?.status).toBe('running')
      if (trigger === 'reopen') {
        await complete()
        const original = ctx.sessionQuery.observeSession.bind(ctx.sessionQuery)
        const spy = vi.spyOn(ctx.sessionQuery, 'observeSession').mockImplementationOnce(async (id, options) => {
          expect(id).toBe(receipt.sessionId)
          await ctx.agentTeams.updateTask(root, { taskId: receipt.taskId, action: 'reopen',
            expectedRevision: ctx.agentTeams.getTask(root, receipt.taskId).revision })
          return original(id, options)
        })
        try {
          releaseRoot.resolve(undefined)
          await root.whenIdle()
          expect(spy).toHaveBeenCalled()
          expect(ctx.teamWorkspace.getState(root).workflow?.status).toBe('running')
          expect(root.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1)?.data.reason.kind).toBe('completed')
        } finally { spy.mockRestore() }
        return
      }
      if (trigger === 'coordinator') await complete()
      releaseRoot.resolve(undefined)
      await root.whenIdle()
      if (trigger === 'coordinator') {
        expect(ctx.teamWorkspace.getState(root).workflow?.status).toBe('completed')
        return
      }
      await complete()
      expect(ctx.teamWorkspace.getState(root).workflow?.status).toBe('running')
      await close(ctx)
      const restored = await stack(dir)
      const resume = () => restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
      const flush = restored.ctx.sessions.flush.bind(restored.ctx.sessions)
      const flushFailure = new Error('Injected workflow flush failure')
      const failure = vi.spyOn(restored.ctx.sessions, 'flush').mockImplementation(async (session) => {
        if (session.id === root.id && session.snapshotEvents().at(-1)?.type === 'workspace-team/process') throw flushFailure
        return flush(session)
      })
      try {
        await expect(resume()).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_PERSISTENCE_UNCONFIRMED', cause: flushFailure })
      } finally { failure.mockRestore() }
      const handle = await resume()
      try {
        expect(restored.ctx.teamWorkspace.getState(handle.agent).workflow?.status).toBe('completed')
        expect(restored.adapter.requests).toHaveLength(0)
        const completions = handle.agent.session.snapshotEvents().filter(event =>
          event.type === 'workspace-team/process' && event.data.status === 'completed')
        expect(completions).toHaveLength(1)
      } finally { await handle.dispose() }
    } finally {
      releaseMember.resolve(undefined)
      releaseRoot.resolve(undefined)
    }
  })

  it.each(['prepared failure', 'prepared recovery', 'prepared reopen', 'notification failure'] as const)('publishes durable task progress at %s', async (trigger) => {
    const { ctx, root, request, instanceId, dir } = await runningReport()
    const receipt = await dispatchAndSettle(ctx, root, request)
    await ctx.agentTeams.updateTask(root, { taskId: receipt.taskId, action: 'complete',
      expectedRevision: ctx.agentTeams.getTask(root, receipt.taskId).revision })
    const checkpoint = ctx.sessionProjections.checkpoint(root.session)
    const initial = ctx.teamWorkspace.getState(root)
    const controller = new AbortController()
    const flush = ctx.sessions.flush.bind(ctx.sessions)
    const fault = new Error('Injected workflow checkpoint stop')
    const seen: string[] = []
    const spy = vi.spyOn(ctx.sessions, 'flush').mockImplementation(async (session) => {
      const last = session.snapshotEvents().at(-1)
      if (session !== root.session || (last?.type !== 'workspace-team/process-prepared' && last?.type !== 'workspace-team/process')) return flush(session)
      seen.push(last.type)
      if (trigger === 'prepared failure' || (trigger === 'notification failure' && last.type === 'workspace-team/process')) throw fault
      const stored = await flush(session)
      if (trigger === 'prepared recovery') controller.abort(fault)
      if (trigger === 'prepared reopen') await ctx.agentTeams.updateTask(root, { taskId: receipt.taskId, action: 'reopen',
        expectedRevision: ctx.agentTeams.getTask(root, receipt.taskId).revision })
      return stored
    })
    const advance = () => ctx.teamWorkspace.advanceWorkflow(root, { instanceId, attempt: 1, expectedRevision: initial.revision,
      ...(trigger === 'prepared recovery' && { data: { checked: true } }) }, controller.signal)
    try {
      const attempt = advance()
      if (trigger === 'prepared recovery') await expect(attempt).rejects.toBe(fault)
      else if (trigger === 'prepared reopen') await expect(attempt).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
      else await expect(attempt).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_PERSISTENCE_UNCONFIRMED', cause: fault })
      expect(seen).toEqual(trigger === 'notification failure' ? ['workspace-team/process-prepared', 'workspace-team/process'] : ['workspace-team/process-prepared'])
    } finally { spy.mockRestore() }
    const state = ctx.teamWorkspace.getState(root)
    const replay = ctx.sessionProjections.restore(checkpoint, root.session.snapshotEvents(), SessionLogOffset(0),
      root.session.header, root.session.firstLiveSeq)
    expect(replay.snapshot.values.teamWorkspace).toEqual(state)
    if (trigger === 'notification failure') {
      expect(state.workflow?.status).toBe('completed')
      return
    }
    expect(state).toEqual(initial)
    if (trigger === 'prepared reopen') {
      expect(await advance()).toEqual(initial)
      return
    }
    if (trigger === 'prepared failure') {
      expect((await advance()).workflow?.status).toBe('completed')
      expect(root.session.snapshotEvents().filter(event => event.type === 'workspace-team/process-prepared')).toHaveLength(1)
      return
    }
    await close(ctx)
    const restored = await stack(dir)
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try {
      expect(restored.ctx.teamWorkspace.getState(handle.agent).workflow).toMatchObject({ status: 'completed', data: { checked: true } })
      expect(handle.agent.session.snapshotEvents().filter(event => event.type === 'workspace-team/process-prepared')).toHaveLength(1)
      expect(restored.adapter.requests).toHaveLength(0)
    } finally { await handle.dispose() }
  })

  it('pins an accepted BPMN attempt across restart and requires a real human decision after parallel tasks', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-process-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('process-root'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    const bob = member('bob')
    const view = await ctx.teamWorkspace.configure(root, { enabled: true, members: [alice, bob], expectedRevision: 0 })
    const nodes = ([
      ['begin', 'start'], ['fork', 'parallelSplit'], ['ledger', 'agent'], ['budget', 'agent'],
      ['join', 'parallelJoin'], ['verify', 'approval'], ['end', 'end'],
    ] as const).map(([id, kind]) => ({ id, kind, name: id }))
    const edges = ['begin:fork', 'fork:ledger', 'fork:budget', 'ledger:join', 'budget:join', 'join:verify', 'verify:end']
      .map((pair, index) => { const [from, to] = pair.split(':'); return { id: `f${index}`, from: from!, to: to! } })
    const proposal = await ctx.teamWorkspace.proposeWorkflow(root, {
      expectedRevision: view.revision, id: 'finance', version: 1, name: 'Close',
      graph: { nodes, edges },
    })
    const instanceId = proposal.workflow!.id
    const start = await ctx.teamWorkspace.startWorkflow(root, { expectedRevision: proposal.revision, instanceId })
    const advance = () => ctx.teamWorkspace.advanceWorkflow(root, {
      expectedRevision: ctx.teamWorkspace.getState(root).revision, instanceId, attempt: 1,
    })
    const req = (nodeId: string, employee: typeof alice) => ({
      memberId: employee.id, requestId: nodeId, subject: nodeId, description: nodeId,
      phase: 'execution' as const, reviewRevision: start.workflow!.reviewRevision!, workflow: { instanceId, nodeId, attempt: 1 },
    })
    const before = req('ledger', alice)
    await expect(ctx.teamWorkspace.dispatch(root, { ...before, writeScopes: ['outside'] })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    const first = await dispatchAndSettle(ctx, root, before)
    const complete = async (receipt: typeof first) => {
      await vi.waitFor(() => { expect(ctx.agents.get(receipt.sessionId)).toBeUndefined() })
      await ctx.agentTeams.updateTask(root, { taskId: receipt.taskId, expectedRevision: ctx.agentTeams.getTask(root, receipt.taskId).revision, action: 'complete' })
    }
    const partial = await advance()
    expect(partial.workflow!.nodes.find(n => n.nodeId === 'join')?.status).toBe('waiting')
    await expect(ctx.teamWorkspace.decideNode(root, { expectedRevision: partial.revision, instanceId, nodeId: 'verify', attempt: 1, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    const second = await dispatchAndSettle(ctx, root, req('budget', bob))
    await complete(first)
    await complete(second)
    const observing = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const observe = ctx.sessionQuery.observeSession.bind(ctx.sessionQuery)
    const spy = vi.spyOn(ctx.sessionQuery, 'observeSession').mockImplementation(async (sessionId, options) => {
      if (sessionId === second.sessionId) {
        observing.resolve(undefined)
        await release.promise
      }
      return observe(sessionId, options)
    })
    try {
      const racing = advance()
      await observing.promise
      const reopened = await ctx.agentTeams.updateTask(root, { taskId: first.taskId,
        expectedRevision: ctx.agentTeams.getTask(root, first.taskId).revision, action: 'reopen' })
      release.resolve(undefined)
      await expect(racing).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
      expect(ctx.teamWorkspace.getState(root).workflow!.nodes.find(n => n.nodeId === 'verify')?.status).toBe('waiting')
      await ctx.agentTeams.updateTask(root, { taskId: first.taskId, expectedRevision: reopened.revision, action: 'reassign', owner: first.sessionId })
      await complete(first)
    } finally {
      release.resolve(undefined)
      spy.mockRestore()
    }
    const approval = await advance()
    expect(approval.workflow!.nodes.find(n => n.nodeId === 'verify')?.status).toBe('ready')
    expect(await advance()).toEqual(approval)
    expect(await ctx.teamWorkspace.dispatch(root, before)).toEqual(first)
    await close(ctx)
    const restored = await stack(dir)
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try {
      expect(restored.ctx.teamWorkspace.getState(handle.agent)).toEqual(approval)
      const rework = await restored.ctx.teamWorkspace.decideNode(handle.agent, {
        expectedRevision: approval.revision, instanceId, attempt: 1,
        nodeId: 'verify', decision: 'return', feedback: 'Recheck ledger', reworkNodeId: 'ledger',
      })
      expect(rework.workflow).toMatchObject({ status: 'returned', attempt: 2 })
      const current = await restored.ctx.teamWorkspace.startWorkflow(handle.agent, { expectedRevision: rework.revision, instanceId })
      expect(current.workflow!.nodes.find(n => n.nodeId === 'ledger')?.status).toBe('ready')
      expect(await restored.ctx.teamWorkspace.dispatch(handle.agent, before)).toEqual(first)
      await expect(restored.ctx.teamWorkspace.dispatch(handle.agent, { ...before, requestId: 'stale' })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    } finally { await handle.dispose() }
  })

  it.each(['failure', 'return', 'retirement'] as const)('reconciles the unadvanced parallel task after %s', async (reason) => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-retained-task-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir, Array.from({ length: 16 }, () => options =>
      reason === 'failure' && options.model === 'bob' ? maxTokensResponse('Partial') : textResponse('Recorded evidence')))
    const root = await ctx.agentLoop.create(SessionId('retained-work'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    const bob = member('bob')
    const config = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice,bob] })
    const nodes = ([
      ['start','start'], ['fork','parallelSplit'], ['a','agent'], ['b','agent'], ['join','parallelJoin'], ['end','end'],
    ] as const).map(([id,kind]) => ({ id, kind, name:id, ...(id === 'b' && { reviewRequired:true }) }))
    const edges = [['start','fork'],['fork','a'],['fork','b'],['a','join'],['b','join'],['join','end']]
      .map(([from,to], i) => ({ id:`f${i}`, from:from!, to:to! }))
    const proposal = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: config.revision, id:'balance',
      version:1, name:'Balance', graph:{ nodes,edges } })
    const instanceId = proposal.workflow!.id
    await ctx.teamWorkspace.startWorkflow(root,{ expectedRevision:proposal.revision,instanceId })
    const request = (id: 'a' | 'b', attempt: number) => ({ memberId:id === 'a' ? alice.id : bob.id, requestId:id + String(attempt),
      phase:'execution' as const, reviewRevision:1, subject:id, description:id, workflow:{ instanceId,attempt,nodeId:id } })
    const settle = async (id: 'a' | 'b', action: 'delete' | 'complete') => {
      const receipt = await dispatchAndSettle(ctx, root, request(id,1))
      await ctx.agentTeams.updateTask(root, { taskId: receipt.taskId, action,
        expectedRevision: ctx.agentTeams.getTask(root, receipt.taskId).revision })
      return receipt
    }
    if (reason !== 'failure') {
      await settle('b','complete')
      await ctx.teamWorkspace.advanceWorkflow(root,{ instanceId,attempt:1,expectedRevision:ctx.teamWorkspace.getState(root).revision })
    }
    const original = reason === 'failure' ? await dispatchAndSettle(ctx, root, request('a',1)) :
      await settle('a', reason === 'retirement' ? 'delete' : 'complete')
    if (reason !== 'failure') {
      await ctx.teamWorkspace.decideNode(root,{ instanceId,attempt:1,expectedRevision:ctx.teamWorkspace.getState(root).revision,
        decision:'return',nodeId:'b',reworkNodeId:'b' })
    } else {
      await settle('b','delete')
      await ctx.agentTeams.updateTask(root, { taskId: original.taskId, action: 'complete',
        expectedRevision: ctx.agentTeams.getTask(root, original.taskId).revision })
    }
    await vi.waitFor(() => {expect(ctx.teamWorkspace.getState(root).workflow?.status).toBe('returned')})
    expect(ctx.teamWorkspace.getState(root).workflow?.nodes.find(node => node.nodeId === 'a'))
      .toMatchObject({ status:'ready',assignmentAttempt:1 })
    await root.whenIdle()
    await close(ctx)
    const restored = await stack(dir)
    const handle = await restored.ctx.agents.resume({ resumeSessionId:root.id,agentOptions:{ provider:'mock',model:'lead' } })
    try {
      const svc = restored.ctx.teamWorkspace
      await svc.startWorkflow(handle.agent,{ expectedRevision:svc.getState(handle.agent).revision,instanceId })
      if (reason === 'retirement') {
        const replacement = await svc.dispatch(handle.agent, request('a', 2))
        expect(replacement.taskId).not.toBe(original.taskId)
      } else {
        await expect(svc.dispatch(handle.agent,request('a',2))).rejects.toMatchObject({ code:'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
        expect(await svc.dispatch(handle.agent,request('a',1))).toEqual(original)
        await handle.agent.whenIdle()
        expect(svc.getState(handle.agent).workflow?.nodes.find(node => node.nodeId === 'a')?.status).toBe('completed')
        const next = await svc.advanceWorkflow(handle.agent,{ expectedRevision:svc.getState(handle.agent).revision,instanceId,attempt:2 })
        expect(next.workflow?.nodes.find(node => node.nodeId === 'a')).toMatchObject({ status:'completed',evidence:'Recorded evidence' })
        expect(restored.ctx.agentTeams.listTasks(handle.agent).filter(task => task.subject === 'a')).toHaveLength(1)
      }
      await svc.dispatch(handle.agent,request('b',2))
    } finally { await handle.dispose() }
  })

  it('asks the user for a work node decision on the recorded result and task versions across recovery', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-result-review-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('activity-review'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    const config = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    const priorCheckpoint = ctx.sessionProjections.checkpoint(root.session)
    const proposed = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: config.revision, id: 'report',
      version: 1, name: 'Report', graph: { nodes: [{ id: 'start', kind: 'start', name: 'Start' },
        { id: 'work', kind: 'agent', name: 'Deliver report', reviewRequired: true }, { id: 'end', kind: 'end', name: 'End' }],
      edges: [{ id: 'a', from: 'start', to: 'work' }, { id: 'b', from: 'work', to: 'end' }] } })
    const instanceId = proposed.workflow!.id
    const started = await ctx.teamWorkspace.startWorkflow(root, { expectedRevision: proposed.revision, instanceId })
    const decision = { instanceId, attempt: 1, decision: 'approve' as const, nodeId: 'work' }
    await expect(ctx.teamWorkspace.decideNode(root, { ...decision, expectedRevision: started.revision }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    const request = { memberId: alice.id, phase: 'execution' as const, requestId: 'one', reviewRevision: 1,
      subject: 'Report', description: 'Deliver report', workflow: { instanceId, attempt: 1, nodeId: 'work' } }
    const receipt = await dispatchAndSettle(ctx, root, request)
    const done = await ctx.agentTeams.updateTask(root, { taskId: receipt.taskId, expectedRevision: 2, action: 'complete' })
    const pending = await ctx.teamWorkspace.advanceWorkflow(root, { instanceId, attempt: 1,
      expectedRevision: ctx.teamWorkspace.getState(root).revision })
    for (const checkpoint of [priorCheckpoint, ctx.sessionProjections.checkpoint(root.session)]) {
      const replay = ctx.sessionProjections.restore(checkpoint, root.session.snapshotEvents(), SessionLogOffset(0),
        root.session.header, root.session.firstLiveSeq)
      expect(replay.snapshot.values.teamWorkspace).toEqual(pending)
    }
    expect(pending.workflow?.nodes[1]).toMatchObject({ status: 'ready', evidence: 'Acknowledged',
      reviewTasks: [{ taskId: receipt.taskId, revision: done.revision }] })
    expect(pending.workflow?.nodes[2]?.status).toBe('waiting')
    await expect(ctx.teamWorkspace.dispatch(root, { ...request, requestId: 'duplicate' }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    await root.whenIdle()
    await close(ctx)
    const restored = await stack(dir)
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try {
      const service = restored.ctx.teamWorkspace
      expect(service.getState(handle.agent)).toEqual(pending)
      const board = restored.ctx.agentTeams
      const reopened = await board.updateTask(handle.agent, { taskId: receipt.taskId, expectedRevision: done.revision, action: 'reopen' })
      await expect(service.decideNode(handle.agent, { ...decision, expectedRevision: pending.revision }))
        .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
      const reassigned = await board.updateTask(handle.agent, { taskId: receipt.taskId,
        expectedRevision: reopened.revision, action: 'reassign', owner: receipt.sessionId })
      await board.updateTask(handle.agent, { taskId: receipt.taskId, expectedRevision: reassigned.revision, action: 'complete' })
      await expect(service.decideNode(handle.agent, { ...decision, expectedRevision: pending.revision }))
        .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
      const returned = await service.decideNode(handle.agent, { ...decision, expectedRevision: pending.revision,
        decision: 'return', reworkNodeId: 'work', feedback: 'Correct the report' })
      expect(returned.workflow?.attempt).toBe(2)
      await service.startWorkflow(handle.agent, { instanceId, expectedRevision: returned.revision })
      const retry = await dispatchAndSettle(restored.ctx, handle.agent, { ...request, requestId: 'two', workflow: { ...request.workflow, attempt: 2 } })
      await board.updateTask(handle.agent, { taskId: retry.taskId, expectedRevision: 2, action: 'complete' })
      const next = await service.advanceWorkflow(handle.agent, { instanceId, attempt: 2,
        expectedRevision: service.getState(handle.agent).revision })
      const finished = await service.decideNode(handle.agent, { ...decision, attempt: 2, expectedRevision: next.revision, feedback: 'Reviewed' })
      expect(finished.workflow?.status).toBe('completed')
      expect(finished.workflow?.nodes[1]?.evidence).toBe('Acknowledged')
    } finally { await handle.dispose() }
  })

  it.each([true, false])('attributes failed activation to entered task with later busy reservation (workflow entered=%s)', async (linked) => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-busy-failure-'))
    storageRoots.push(dir)
    const { ctx, adapter } = await stack(dir, [textResponse('Ready'), textResponse('Reviewed'), 'hang', textResponse('Inspect')])
    const root = await ctx.agentLoop.create(SessionId('busy-process-root'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    const config = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    const nodes = ([
      ['start','start'], ['fork','parallelSplit'], ['signed','approval'], ['report','agent'], ['join','parallelJoin'], ['end','end'],
    ] as const).map(([id,kind]) => ({ id,kind,name:id }))
    const edges = [['start','fork'],['fork','signed'],['fork','report'],['signed','join'],['report','join'],['join','end']]
      .map(([from,to], i) => ({ id:`f${i}`, from:from!, to:to! }))
    const proposal = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision:config.revision,
      id:'busy',name:'Busy',version:1,graph:{ nodes,edges } })
    const instanceId = proposal.workflow!.id
    const started = await ctx.teamWorkspace.startWorkflow(root,{ expectedRevision:proposal.revision,instanceId })
    await root.whenIdle()
    await ctx.teamWorkspace.decideNode(root,{ expectedRevision:started.revision,instanceId,attempt:1,nodeId:'signed',decision:'approve' })
    await root.whenIdle()
    const work = { memberId:alice.id,requestId:'report',phase:'execution' as const,reviewRevision:1,subject:'Report',description:'Report',
      workflow:{ instanceId,attempt:1,nodeId:'report' } }
    const plan = { memberId:alice.id,requestId:'research',phase:'planning' as const,subject:'Research',description:'Research' }
    const receipt = await ctx.teamWorkspace.dispatch(root,linked ? work : plan)
    await vi.waitFor(() => {expect(adapter.requests.some(call => call.model === 'alice')).toBe(true)})
    await expect(ctx.teamWorkspace.dispatch(root,linked ? plan : work)).rejects.toMatchObject({ code:'TEAM_WORKSPACE_MEMBER_BUSY' })
    const ended = Promise.withResolvers<undefined>()
    ctx.on('subagent/end', (info) => {if (info.id === receipt.sessionId) ended.resolve(undefined)}, { global:true })
    ctx.agents.get(receipt.sessionId)!.cancel({ kind:'user' })
    await ended.promise
    // A serialized coordinator operation waits for the failed-activation transition to finish.
    expect(await ctx.teamWorkspace.dispatch(root,linked ? work : plan)).toEqual(receipt)
    await vi.waitFor(() => {expect(ctx.teamWorkspace.getState(root).workflow!.status).toBe(linked ? 'returned' : 'running')})
    expect(ctx.teamWorkspace.getState(root).workflow!.nodes.find(row => row.nodeId === 'signed')?.status).toBe('completed')
  })

  it('requires user confirmation again after a workflow member stops without finishing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-failed-task-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir, [textResponse('Ready'), maxTokensResponse('Partial work'), textResponse('Inspect failure')])
    const root = await ctx.agentLoop.create(SessionId('failed-process-root'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    const config = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    const graph = { nodes: [{ id: 'begin', name: 'Begin', kind: 'start' as const },
      { id: 'report', name: 'Report', kind: 'agent' as const }, { id: 'end', name: 'End', kind: 'end' as const }],
    edges: [{ id: 'a', from: 'begin', to: 'report' }, { id: 'b', from: 'report', to: 'end' }] }
    const proposed = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: config.revision, id: 'reports',
      name: 'Reports', version: 1, graph })
    const instanceId = proposed.workflow!.id
    await ctx.teamWorkspace.startWorkflow(root, { expectedRevision: proposed.revision, instanceId })
    await root.whenIdle()
    const request = { memberId: alice.id, phase: 'execution' as const, reviewRevision: 1, subject: 'Report', description: 'Prepare report',
      requestId: 'first-report', workflow: { instanceId, nodeId: 'report', attempt: 1 } }
    await ctx.teamWorkspace.dispatch(root, request)
    await vi.waitFor(() => {
      expect(ctx.teamWorkspace.getState(root).workflow).toMatchObject({ status: 'returned', attempt: 2 })
    })
    await expect(ctx.teamWorkspace.dispatch(root, { ...request, requestId: 'retry' }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
  })

  it.each(['worker evidence', '   '])('requires marked department worker output at recovery (%j)', async (output) => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-department-evidence-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir, Array.from({ length: 16 }, () => options =>
      textResponse(options.model === 'bob' ? output : 'Head report')))
    const root = await ctx.agentLoop.create(SessionId('department-evidence'), { provider: 'mock', model: 'lead' })
    const departmentId = brandString<TeamDepartmentId>('delivery')
    const head = { ...member('alice'), departmentId }
    const worker = { ...member('bob'), departmentId }
    const configured = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [head, worker],
      departments: [{ id: departmentId, name: 'Delivery', responsibilities: 'Build reports', leaderMemberId: head.id }] })
    const proposal = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: configured.revision, id: 'report',
      version: 1, name: 'Report', graph: { nodes: [{ id: 'start', name: 'Start', kind: 'start' },
        { id: 'report', name: 'Report', kind: 'agent', departmentId }, { id: 'end', name: 'End', kind: 'end' }],
      edges: [{ id: 'a', from: 'start', to: 'report' }, { id: 'b', from: 'report', to: 'end' }] } })
    const instanceId = proposal.workflow!.id
    await ctx.teamWorkspace.startWorkflow(root, { expectedRevision: proposal.revision, instanceId })
    await root.whenIdle()
    const entered = Promise.withResolvers<Agent>()
    const release = Promise.withResolvers<undefined>()
    ctx.on('agent/turn-stopping', async ({ agent }) => {
      if (ctx.teamWorkspace.getState(root).members.find(row => row.id === head.id)?.sessionId === agent.id) {
        entered.resolve(agent)
        await release.promise
      }
    }, { global: true })
    const request = { memberId: head.id, phase: 'execution' as const, requestId: 'head', reviewRevision: 1,
      subject: 'Report', description: 'Prepare report', workflow: { instanceId, attempt: 1, nodeId: 'report' } }
    try {
      const parent = await ctx.teamWorkspace.dispatch(root, request)
      const actor = await entered.promise
      const child = await ctx.teamWorkspace.dispatch(actor, { ...request, memberId: worker.id, requestId: 'worker', parentTaskId: parent.taskId })
      await vi.waitFor(() => { expect(ctx.agents.get(child.sessionId)).toBeUndefined() })
      release.resolve(undefined)
      await vi.waitFor(() => { expect(ctx.agents.get(parent.sessionId)).toBeUndefined() })
      await root.whenIdle()
      for (const { taskId } of [parent, child]) await ctx.agentTeams.updateTask(root, { taskId, action: 'complete',
        expectedRevision: ctx.agentTeams.getTask(root, taskId).revision })
      await close(ctx)
      const restored = await stack(dir)
      const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
      try {
        const workflow = restored.ctx.teamWorkspace.getState(handle.agent).workflow
        expect(workflow?.nodes[1]).toEqual(output.trim() ? { nodeId: 'report', status: 'completed', evidence: 'Head report' } :
          { nodeId: 'report', status: 'ready' })
      } finally { await handle.dispose() }
    } finally { release.resolve(undefined) }
  })

  it('retires returned head and delegated tasks separately before explicit workflow resumption', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-workflow-retirement-'))
    storageRoots.push(dir)
    const { ctx, adapter } = await stack(dir, [textResponse('Ready'), 'hang', 'hang',
      ...Array.from({ length: 12 }, () => textResponse('Acknowledged'))])
    const root = await ctx.agentLoop.create(SessionId('retirement-root'), { provider: 'mock', model: 'lead' })
    const departmentId = brandString<TeamDepartmentId>('delivery')
    const head = { ...member('alice'), departmentId }
    const worker = { ...member('bob'), departmentId }
    const configured = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true,
      members: [head, worker], departments: [{ id: departmentId, name: 'Delivery', responsibilities: 'Build reports', leaderMemberId: head.id }] })
    const proposal = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: configured.revision,
      id: 'delivery', name: 'Delivery', version: 1, graph: {
        nodes: [{ id: 'begin', name: 'Begin', kind: 'start' }, { id: 'work', name: 'Work', kind: 'agent', departmentId },
          { id: 'end', name: 'End', kind: 'end' }],
        edges: [{ id: 'a', from: 'begin', to: 'work' }, { id: 'b', from: 'work', to: 'end' }],
      } })
    const instanceId = proposal.workflow!.id
    await ctx.teamWorkspace.startWorkflow(root, { expectedRevision: proposal.revision, instanceId })
    await root.whenIdle()
    const assignment = { memberId: head.id, requestId: 'head-work', phase: 'execution' as const, reviewRevision: 1,
      subject: 'Build report', description: 'Build the report', workflow: { instanceId, nodeId: 'work', attempt: 1 } }
    const parent = await ctx.teamWorkspace.dispatch(root, assignment)
    await vi.waitFor(() => { expect(adapter.requests.some(request => request.model === 'alice')).toBe(true) })
    const actor = ctx.agents.get(parent.sessionId)!
    const child = await ctx.teamWorkspace.dispatch(actor, { ...assignment, requestId: 'worker-work',
      memberId: worker.id, parentTaskId: parent.taskId })
    const request = { expectedRevision: ctx.teamWorkspace.getState(root).revision, instanceId, attempt: 1,
      taskId: parent.taskId, taskRevision: ctx.agentTeams.getTask(root, parent.taskId).revision }
    await expect(ctx.teamWorkspace.retireWorkflowTask(actor, request)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_ROOT_REQUIRED' })
    await expect(ctx.teamWorkspace.retireWorkflowTask(root, request)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_RECOVERY_UNAVAILABLE' })
    await ctx.teamWorkspace.stop(root)
    await vi.waitFor(() => {
      expect(ctx.agents.get(parent.sessionId)).toBeUndefined()
      expect(ctx.agents.get(child.sessionId)).toBeUndefined()
      expect(ctx.teamWorkspace.getState(root).workflow).toMatchObject({ status: 'returned', attempt: 2 })
    })
    await root.whenIdle()
    const returned = ctx.teamWorkspace.getState(root)
    expect(returned.workflowAssignments).toEqual([
      { memberId: head.id, sessionId: parent.sessionId, taskId: parent.taskId, attempt: 1 },
      { memberId: worker.id, sessionId: child.sessionId, taskId: child.taskId, parentTaskId: parent.taskId, attempt: 1 },
    ])
    expect(ctx.sessionProjections.snapshot(root.session, ['teamWorkspace']).values.teamWorkspace).toEqual(returned)
    const current = { ...request, expectedRevision: returned.revision, attempt: 2 }
    for (const patch of [{ expectedRevision: returned.revision - 1 }, { attempt: 1 },
      { instanceId: brandString<TeamWorkflowInstanceId>('11111111-1111-4111-8111-111111111111') }]) {
      await expect(ctx.teamWorkspace.retireWorkflowTask(root, { ...current, ...patch }))
        .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
    }
    const unrelated = await ctx.agentTeams.createTask(root, { subject: 'Other', description: 'Other workflow' })
    await expect(ctx.teamWorkspace.retireWorkflowTask(root, { ...current, taskId: unrelated.id, taskRevision: unrelated.revision }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_RECOVERY_UNAVAILABLE' })
    await expect(ctx.teamWorkspace.retireWorkflowTask(root, { ...current, taskRevision: current.taskRevision - 1 }))
      .rejects.toMatchObject({ code: 'TEAM_TASK_STALE_REVISION' })
    const retired = await ctx.teamWorkspace.retireWorkflowTask(root, current)
    expect(retired.workflow).toEqual(returned.workflow)
    expect(retired.revision).toBe(returned.revision)
    expect(ctx.agentTeams.getTask(root, parent.taskId).status).toBe('deleted')
    await expect(ctx.teamWorkspace.startWorkflow(root, { expectedRevision: returned.revision, instanceId }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_WORKFLOW_BUSY' })
    const persistenceFailure = new Error('retirement flush unavailable')
    const restoreFlush = vi.spyOn(ctx.sessions, 'flush').mockRejectedValueOnce(persistenceFailure)
    let retirementFailure: unknown
    try {
      await ctx.teamWorkspace.retireWorkflowTask(root, { ...current, taskId: child.taskId,
        taskRevision: ctx.agentTeams.getTask(root, child.taskId).revision })
    } catch (error: unknown) { retirementFailure = error }
    finally { restoreFlush.mockRestore() }
    expect(remoteErrorOf(retirementFailure)).toMatchObject({
      code: 'TEAM_TASK_PERSISTENCE_UNCONFIRMED', details: { taskId: child.taskId },
      cause: { code: 'TEAM_TASK_PERSISTENCE_UNCONFIRMED', cause: persistenceFailure },
    })
    expect(ctx.agentTeams.getTask(root, child.taskId).status).toBe('deleted')
    expect(ctx.teamWorkspace.getState(root).workflow!.status).toBe('returned')
    await ctx.sessions.flush(root.session)
    await close(ctx)
    const restored = await stack(dir)
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try {
      expect(restored.ctx.agentTeams.getTask(handle.agent, parent.taskId).status).toBe('deleted')
      expect(restored.ctx.teamWorkspace.getState(handle.agent)).toEqual(returned)
      const started = await restored.ctx.teamWorkspace.startWorkflow(handle.agent, { expectedRevision: returned.revision, instanceId })
      expect(started.workflow).toMatchObject({ status: 'running', attempt: 2 })
      const replacement = await restored.ctx.teamWorkspace.dispatch(handle.agent,
        { ...assignment, requestId: 'new-head-work', workflow: { ...assignment.workflow, attempt: 2 } })
      expect(replacement.sessionId).toBe(parent.sessionId)
      expect(replacement.taskId).not.toBe(parent.taskId)
    } finally { await handle.dispose() }
  })

  it.each(['running', 'returned'] as const)('keeps a %s workflow unchanged when a global review omits a scope change', async (status) => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-node-review-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('node-review-root'), { provider: 'mock', model: 'lead' })
    const configured = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [member('alice')] })
    const proposal = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: configured.revision, id: 'report',
      version: 1, name: 'Report', graph: { nodes: [{ id: 'start', kind: 'start', name: 'Start' },
        { id: 'work', kind: 'agent', name: 'Prepare report', reviewRequired: true }, { id: 'end', kind: 'end', name: 'End' }],
      edges: [{ id: 'a', from: 'start', to: 'work' }, { id: 'b', from: 'work', to: 'end' }] } })
    const started = await ctx.teamWorkspace.startWorkflow(root, { expectedRevision: proposal.revision, instanceId: proposal.workflow!.id })
    await root.whenIdle()
    const current = status === 'running' ? started : await ctx.teamWorkspace.requestReview(root, {
      expectedRevision: started.revision, content: 'Include a tax comparison in the report',
      scope: { label: 'Expanded report', reason: 'The owner added a tax comparison to the accepted scope' },
      workflowChange: { instanceId: proposal.workflow!.id, attempt: 1 },
    })
    const eventsBefore = root.session.snapshotEvents().filter(event => event.type.startsWith('workspace-team/'))
    const rejected = ctx.teamWorkspace.requestReview(root, { expectedRevision: current.revision, content: 'Confirm the prepared report',
      scope: { label: 'Report checkpoint', reason: 'Confirm the current activity output' } })
    await expect(rejected).rejects.toMatchObject({ name: 'HarnessError', code: 'TEAM_WORKSPACE_WORKFLOW_NODE_REVIEW_REQUIRED' })
    await expect(rejected).rejects.toThrow(/complete.*task.*advanceWorkflow.*decideNode/iu)
    expect(ctx.teamWorkspace.getState(root)).toEqual(current)
    expect(root.session.snapshotEvents().filter(event => event.type.startsWith('workspace-team/'))).toEqual(eventsBefore)
  })

  it('pauses only an explicitly identified accepted workflow for changed scope without recording request metadata', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-workflow-change-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('workflow-change-root'), { provider: 'mock', model: 'lead' })
    const configured = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [member('alice')] })
    const proposal = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: configured.revision, id: 'report',
      version: 1, name: 'Report', graph: { nodes: [{ id: 'start', kind: 'start', name: 'Start' },
        { id: 'work', kind: 'agent', name: 'Prepare report' }, { id: 'end', kind: 'end', name: 'End' }],
      edges: [{ id: 'a', from: 'start', to: 'work' }, { id: 'b', from: 'work', to: 'end' }] } })
    const instanceId = proposal.workflow!.id
    const change = { content: 'Include the newly requested tax comparison',
      scope: { label: 'Expanded report', reason: 'The owner added a tax comparison to the accepted report scope' } }
    await expect(ctx.teamWorkspace.requestReview(root, { ...change, expectedRevision: proposal.revision,
      workflowChange: { instanceId, attempt: 1 } })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
    const started = await ctx.teamWorkspace.startWorkflow(root, { expectedRevision: proposal.revision, instanceId })
    await root.whenIdle()
    for (const workflowChange of [{ instanceId: brandString<typeof instanceId>('11111111-1111-4111-8111-111111111111'), attempt: 1 },
      { instanceId, attempt: 2 }]) {
      await expect(ctx.teamWorkspace.requestReview(root, { ...change, expectedRevision: started.revision, workflowChange }))
        .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
      expect(ctx.teamWorkspace.getState(root)).toEqual(started)
    }
    const pending = await ctx.teamWorkspace.requestReview(root, { ...change, expectedRevision: started.revision,
      workflowChange: { instanceId, attempt: 1 } })
    expect(pending.workflow).toMatchObject({ id: instanceId, status: 'returned', attempt: 2,
      nodes: [{ nodeId: 'start', status: 'waiting' }, { nodeId: 'work', status: 'waiting' }, { nodeId: 'end', status: 'waiting' }] })
    const reviewEvents = () => root.session.snapshotEvents().filter(event => event.type === 'workspace-team/deliverable-review')
    expect(reviewEvents().map(event => event.data)).toEqual([{ ...change, revision: 1, status: 'pending' }])
    const approved = await ctx.teamWorkspace.decideReview(root, { expectedRevision: pending.revision, reviewRevision: 1, decision: 'approve' })
    expect(approved.workflow).toEqual(pending.workflow)
    await root.whenIdle()
    await expect(ctx.teamWorkspace.requestReview(root, { ...change, expectedRevision: approved.revision,
      workflowChange: { instanceId, attempt: 1 } })).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
    const revised = await ctx.teamWorkspace.requestReview(root, { ...change, expectedRevision: approved.revision,
      workflowChange: { instanceId, attempt: 2 } })
    expect(revised.workflow).toEqual(pending.workflow)
    expect(reviewEvents().every(event => !Object.hasOwn(event.data, 'workflowChange'))).toBe(true)
  })

  it('rejects workflow scope-change declarations without an accepted current process', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-completed-change-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('completed-change-root'), { provider: 'mock', model: 'lead' })
    const configured = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [member('alice')] })
    const change = { content: 'Review a changed scope', scope: { label: 'Expanded report', reason: 'Add tax comparisons' },
      workflowChange: { instanceId: brandString<TeamWorkflowInstanceId>('11111111-1111-4111-8111-111111111111'), attempt: 1 } }
    await expect(ctx.teamWorkspace.requestReview(root, { ...change, expectedRevision: configured.revision }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
    const proposal = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: configured.revision, id: 'empty',
      version: 1, name: 'Empty', graph: { nodes: [{ id: 'start', kind: 'start', name: 'Start' },
        { id: 'end', kind: 'end', name: 'End' }], edges: [{ id: 'a', from: 'start', to: 'end' }] } })
    const completed = await ctx.teamWorkspace.startWorkflow(root, { expectedRevision: proposal.revision,
      instanceId: proposal.workflow!.id })
    expect(completed.workflow?.status).toBe('completed')
    await root.whenIdle()
    await expect(ctx.teamWorkspace.requestReview(root, { ...change, expectedRevision: completed.revision,
      workflowChange: { instanceId: proposal.workflow!.id, attempt: 1 } }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STALE_REVISION' })
    expect(ctx.teamWorkspace.getState(root)).toEqual(completed)
  })

  it.each(['proposed', 'completed'] as const)('allows ordinary global reviews beside a %s workflow', async (status) => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-inactive-review-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('inactive-review-root'), { provider: 'mock', model: 'lead' })
    const configured = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [member('alice')] })
    const proposal = await ctx.teamWorkspace.proposeWorkflow(root, { expectedRevision: configured.revision, id: 'empty',
      version: 1, name: 'Empty', graph: { nodes: [{ id: 'start', kind: 'start', name: 'Start' },
        { id: 'end', kind: 'end', name: 'End' }], edges: [{ id: 'a', from: 'start', to: 'end' }] } })
    const current = status === 'proposed' ? proposal : await ctx.teamWorkspace.startWorkflow(root, {
      expectedRevision: proposal.revision, instanceId: proposal.workflow!.id,
    })
    await root.whenIdle()
    const review = await ctx.teamWorkspace.requestReview(root, { expectedRevision: current.revision,
      content: 'Review an independent report', scope: { label: 'Independent report', reason: 'Assess a separate reporting request' } })
    expect(review.review).toMatchObject({ status: 'pending', revision: 1 })
    expect(review.workflow).toEqual(current.workflow)
  })

  it('approves and restores scoped reports without adopting the software workflow', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-company-deliverables-'))
    storageRoots.push(dir)
    const { ctx, adapter } = await stack(dir, [textResponse('Approved'), 'hang',
      ...Array.from({ length: 8 }, () => textResponse('Acknowledged'))])
    const root = await ctx.agentLoop.create(SessionId('company-review'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    const configured = await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    const proposal = { content: 'Review the invoice reconciliation', scope: { label: 'Supplier invoices', reason: 'Quarter-end close' },
      artifacts: [{ memberId: alice.id, kind: 'reconciliation-ledger', title: 'Ledger', html: '<html>Ledger</html>' }] }
    await expect(ctx.teamWorkspace.requestReview(root, { ...proposal, expectedRevision: configured.revision,
      artifacts: [{ ...proposal.artifacts[0]!, memberId: member('outsider').id }] }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_INVALID_REVIEW' })
    const pending = await ctx.teamWorkspace.requestReview(root, { ...proposal, expectedRevision: configured.revision })
    const request: DispatchTeamRequest = { memberId: alice.id, requestId: 'apply-ledger', subject: 'Apply ledger',
      description: 'Record approved adjustments', phase: 'execution', reviewRevision: 1 }
    await expect(ctx.teamWorkspace.dispatch(root, request)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    const approved = await ctx.teamWorkspace.decideReview(root, { expectedRevision: pending.revision, reviewRevision: 1, decision: 'approve' })
    expect(approved.delivery).toBeUndefined()
    expect(root.session.snapshotEvents().filter(event => event.type === 'workspace-team/deliverable-review').map(event => event.data))
      .toEqual([{ ...proposal, revision: 1, status: 'pending' }, { ...proposal, revision: 1, status: 'approved' }])
    await root.whenIdle()
    const running = await ctx.teamWorkspace.dispatch(root, request)
    await vi.waitFor(() => { expect(adapter.requests.some(row => row.model === 'alice')).toBe(true) })
    const child = ctx.agents.get(running.sessionId)!
    expect(ctx.teamWorkspace.canExecute(child)).toBe(true)
    const next = await ctx.teamWorkspace.requestReview(root, { expectedRevision: ctx.teamWorkspace.getState(root).revision,
      content: 'Review follow-up controls',
      scope: { label: 'Controls', reason: 'Prevent reconciliation mismatches in later reports' } })
    expect(ctx.teamWorkspace.canExecute(child)).toBe(false)
    expect(ctx.teamWorkspace.canOfferExecutionTools(child)).toBe(false)
    const nextRequest = { ...request, requestId: 'apply-controls' }
    await expect(ctx.teamWorkspace.dispatch(root, nextRequest)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    await ctx.teamWorkspace.stop(root)
    await vi.waitFor(() => { expect(ctx.agents.get(running.sessionId)).toBeUndefined() })
    await ctx.teamWorkspace.decideReview(root, { expectedRevision: next.revision, reviewRevision: 2, decision: 'approve' })
    await expect(ctx.teamWorkspace.dispatch(root, nextRequest)).rejects.toMatchObject({ code: 'TEAM_WORKSPACE_APPROVAL_REQUIRED' })
    const assignment = await ctx.teamWorkspace.dispatch(root, { ...nextRequest, reviewRevision: 2 })
    await vi.waitFor(() => { expect(ctx.agents.get(assignment.sessionId)).toBeUndefined() })
    await root.whenIdle()
    const accepted = ctx.teamWorkspace.getState(root)
    await ctx.sessions.flush(root.session)
    await close(ctx)
    const restored = await stack(dir)
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try { expect(restored.ctx.teamWorkspace.getState(handle.agent)).toEqual(accepted) }
    finally { await handle.dispose() }
  })

  it('preserves the event format for decisions on historical architecture proposals', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-legacy-architecture-'))
    storageRoots.push(dir)
    const { ctx } = await stack(dir)
    const root = await ctx.agentLoop.create(SessionId('legacy-architecture'), { provider: 'mock', model: 'lead' })
    const alice = member('alice')
    await ctx.teamWorkspace.configure(root, { expectedRevision: 0, enabled: true, members: [alice] })
    const review = { stage: 'architecture', status: 'pending', revision: 1, content: 'Historical architecture',
      artifacts: (['product-architecture', 'project-architecture', 'technical-architecture'] as const).map(kind => ({
        kind, memberId: alice.id, title: kind, html: `<svg><text>${kind}</text></svg>`,
      })) } as const
    root.session.append('workspace-team/delivery-workflow', { version: 1 })
    root.session.append('workspace-team/review', review)
    await ctx.sessions.flush(root.session)
    await close(ctx)

    const restored = await stack(dir)
    const handle = await restored.ctx.agents.resume({ resumeSessionId: root.id, agentOptions: { provider: 'mock', model: 'lead' } })
    try {
      const { revision } = restored.ctx.teamWorkspace.getState(handle.agent)
      const approved = { ...review, status: 'approved' }
      const after = await restored.ctx.teamWorkspace.decideReview(handle.agent, { expectedRevision: revision, reviewRevision: 1,
        decision: 'approve' })
      expect(after.delivery?.architecture).toEqual(approved)
      expect(handle.agent.session.snapshotEvents().filter(event => event.type === 'workspace-team/review').map(event => event.data))
        .toEqual([review, approved])
      await handle.agent.whenIdle()
    } finally { await handle.dispose() }
  })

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
    await expect(propose({ content: 'Cannot bypass the software approvals', scope: { label: 'Other workflow', reason: 'No stages' } }))
      .rejects.toMatchObject({ code: 'TEAM_WORKSPACE_STAGE_REQUIRED' })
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
