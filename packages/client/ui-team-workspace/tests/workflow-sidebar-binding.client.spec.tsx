// @vitest-environment jsdom

import { expect, it, onTestFinished, vi } from 'vitest'
import { Service } from '@deepseek-ai/cordis'
import { waitFor } from '@testing-library/react'
import { RemoteError, SlotTestRuntime, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import * as resources from '@deepseek-ai/dsh-client-resources/client'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionProjectionsValue } from '@deepseek-ai/dsh-api-session-controller/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { RetireTeamWorkflowTask, TeamMemberId, TeamProfileSettings, TeamWorkflowInstanceId, TeamWorkspaceView } from '@deepseek-ai/dsh-team-workspace/types'
import * as teamWorkspace from '../src/client/index.ts'
import type { TeamViewInjected } from '../src/client/TeamView.tsx'
import { WorkflowSidebarTab } from '../src/client/WorkflowSidebar.tsx'
import { NS } from '../src/client/locales.ts'
import { workflowAddress, workflowResourceProvider } from '../src/client/workflow-sidebar.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'test.teamWorkflow.tab': { kind: 'single'; scope: 'session' }
  }
}

const HOST = 'host-a' as SessionId
const SOURCE = 'source-b' as SessionId
const OTHER = 'other-c' as SessionId
const INSTANCE = 'workflow-instance' as TeamWorkflowInstanceId
const testTabInfo = (() => ({ tab: { contentId: workflowAddress(SOURCE) } })) as Parameters<typeof WorkflowSidebarTab>[0]['useTabInfo']
const TestTab = (props: PropsRuntime<'test.teamWorkflow.tab'> & PropsRenderSlots<'team.workflow.progress'> & PropsLocale<typeof NS>) =>
  <WorkflowSidebarTab {...props} useTabInfo={testTabInfo} />
const SourceProbe = ({ sessionId, useProjection }: PropsRuntime<'team.workflow.progress'>) => {
  const team = useProjection('teamWorkspace')
  return <p>{sessionId}:{team?.revision}</p>
}

it('renders the resource source Session inside the real Session provider and releases it on unmount', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  const host = await runtime.sessions.add({ id: HOST })
  await runtime.sessions.add({ id: SOURCE })
  await runtime.sessions.setProjection(HOST, 'teamWorkspace', { enabled: true, revision: 1, members: [] })
  await runtime.sessions.setProjection(SOURCE, 'teamWorkspace', { enabled: true, revision: 23, members: [] })
  const reference = runtime.sessions.retain(host, { source: 'mainView' })
  onTestFinished(() => { reference.release() })
  await runtime.mount(resources)
  runtime.ctx.effect(() => runtime.ctx.resources.register(workflowResourceProvider(runtime.sessions)), 'workflow source test')
  await runtime.declare({ 'test.teamWorkflow.tab': { kind: 'single', scope: 'session' } })
  runtime.slots.register({
    name: 'test.teamWorkflow.tab', locale: NS,
    children: { 'team.workflow.progress': { kind: 'single', scope: 'session' } },
  }, TestTab)
  runtime.slots.register({ name: 'team.workflow.progress' }, SourceProbe)
  const view = runtime.renderSlot('test.teamWorkflow.tab', {}, { session: reference })
  await waitFor(() => { expect(view.view.getByText('source-b:23')).toBeTruthy() })
  expect(view.view.queryByText('host-a:1')).toBeNull()
  expect(runtime.sessions.retainInfo(SOURCE).getSnapshot().retainedBy.teamWorkflow).toBe(1)
  await runtime.dispose()
  expect(runtime.sessions.retainInfo(SOURCE).getSnapshot().retainedBy.teamWorkflow).toBeUndefined()
})

it('opens the bound source in its current host and ignores success after the host changes', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  const settings = stubConfigForm<TeamProfileSettings>()
  runtime.ctx.reflect.provide('configForms', { get: () => settings.scope, whileServed: () => () => {} })
  runtime.ctx.reflect.provide('modelDirectories', { catalogSource: createSnapshotStore({ status: 'loading' }) })
  runtime.ctx.reflect.provide('uiSubagent', { openConversationAside: vi.fn() })
  const mounted = createSnapshotStore<SessionId | undefined>(HOST)
  const openResource = vi.fn()
  runtime.ctx.reflect.provide('sidebarRight', { mounted, openResource })
  runtime.ctx.reflect.provide('sidebarRightTabs', { register: () => () => {} })
  let finish: () => void = () => {}
  const start = vi.fn(() => new Promise<{ ok: true; value: null }>((resolve) => {
    finish = () => { resolve({ ok: true, value: null }) }
  }))
  runtime.remote.provideNamespaces({ session: {}, subagents: {}, teamWorkspace: {
    startWorkflow: start,
    decideNode: vi.fn().mockResolvedValue({ ok: true, value: null }),
    decideReview: vi.fn().mockResolvedValue({ ok: true, value: null }),
  } })
  await runtime.sessions.add({ id: SOURCE })
  const reference = runtime.sessions.retain(SOURCE, { source: 'mainView' })
  onTestFinished(() => { reference.release() })
  await runtime.mount(resources)
  await runtime.declare({ 'conversation.view': { kind: 'list', scope: 'session' } })
  await runtime.mount(teamWorkspace)
  const entry = runtime.slots.entries('conversation.view').find(row => row.options.id === 'team')
  const injected = entry?.inject?.(SOURCE as never)
  expect(injected).toBeDefined()
  const commands = injected?.workflowCommands as TeamViewInjected['workflowCommands']
  const decide = injected?.decide as TeamViewInjected['decide']

  const first = commands.start({ expectedRevision: 1, instanceId: INSTANCE })
  finish()
  expect(await first).toBeNull()
  expect(openResource).toHaveBeenCalledExactlyOnceWith(workflowAddress(SOURCE))
  openResource.mockClear()

  const late = commands.start({ expectedRevision: 2, instanceId: INSTANCE })
  mounted.set(OTHER)
  finish()
  expect(await late).toBeNull()
  expect(openResource).not.toHaveBeenCalled()

  mounted.set(HOST)
  await decide(3, 2, 'approve')
  expect(openResource).toHaveBeenCalledExactlyOnceWith(workflowAddress(SOURCE))
  openResource.mockClear()
  await commands.decide({ expectedRevision: 4, instanceId: INSTANCE, attempt: 1, nodeId: 'Review', decision: 'approve' })
  expect(openResource).toHaveBeenCalledExactlyOnceWith(workflowAddress(SOURCE))
})

/** Bind real recovery commands to a source distinct from the visible host. */
const recoveryBinding = async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  const settings = stubConfigForm<TeamProfileSettings>()
  runtime.ctx.reflect.provide('configForms', { get: () => settings.scope, whileServed: () => () => {} })
  runtime.ctx.reflect.provide('modelDirectories', { catalogSource: createSnapshotStore({ status: 'loading' }) })
  runtime.ctx.reflect.provide('uiSubagent', { openConversationAside: vi.fn() })
  runtime.ctx.reflect.provide('sidebarRight', { mounted: createSnapshotStore<SessionId | undefined>(HOST), openResource: vi.fn() })
  runtime.ctx.reflect.provide('sidebarRightTabs', { register: () => () => {} })
  const selection = { provider: 'provider-a', model: 'model-a', contextBudget: { contextWindow: 32_000 } } satisfies ModelSelection
  const team = { enabled: true, revision: 8, members: [{ id: 'member' as TeamMemberId, name: 'Worker',
    role: 'Developer', instructions: 'Build the report', model: selection, sessionId: OTHER, started: true }] } satisfies TeamWorkspaceView
  const board = { enabled: true, tasks: [] }
  const request: RetireTeamWorkflowTask = { expectedRevision: 8, instanceId: INSTANCE, attempt: 2,
    taskId: 'task-20' as RetireTeamWorkflowTask['taskId'], taskRevision: 4 }
  const baseline: SessionProjectionsValue = { kind: 'sequenced', asOfSeq: 20, values: { teamWorkspace: team, agentTeam: board } }
  const retire = vi.fn<(id: SessionId, request: RetireTeamWorkflowTask) => Promise<RemoteResult<TeamWorkspaceView>>>()
    .mockResolvedValue({ ok: true, value: team })
  const start = vi.fn().mockResolvedValue({ ok: true, value: team })
  const select = vi.fn<(request: ModelSelection & { childSessionId: SessionId }) => Promise<RemoteResult<{ selected: ModelSelection }>>>()
    .mockResolvedValue({ ok: true, value: { selected: selection } })
  const projections = vi.fn<(request: { sessionId: SessionId }) => Promise<RemoteResult<SessionProjectionsValue>>>()
    .mockResolvedValue({ ok: true, value: baseline })
  // Namespaces are sibling services, so consumers must declare their Cordis dependencies.
  await runtime.ctx.plugin({
    name: 'workflow-recovery-remote-fixture',
    apply(ctx) {
      ctx.provide('remote.teamWorkspace', { retireWorkflowTask: retire, startWorkflow: start })
      ctx.provide('remote.subagents', { selectModelByUser: select })
      ctx.provide('remote.session', { projections })
    },
  }).await()
  const remote = new (class extends Service {})(runtime.ctx.isolate('remote'), 'remote')
  runtime.ctx.reflect.set('remote', remote)
  await runtime.sessions.add({ id: SOURCE })
  await runtime.sessions.setProjection(SOURCE, 'teamWorkspace', team)
  await runtime.sessions.setProjection(SOURCE, 'agentTeam', board)
  const reference = runtime.sessions.retain(SOURCE, { source: 'mainView' })
  onTestFinished(() => { reference.release() })
  await runtime.mount(resources)
  await runtime.declare({ 'conversation.view': { kind: 'list', scope: 'session' } })
  await runtime.mount(teamWorkspace)
  const entry = runtime.slots.entries('conversation.view').find(row => row.options.id === 'team')
  const bind = () => {
    if (entry?.inject === undefined) throw new Error('Missing Team source binding')
    const injected = entry.inject(SOURCE as never)
    return {
      workflowCommands: injected.workflowCommands as TeamViewInjected['workflowCommands'],
      retireWorkflowTask: injected.retireWorkflowTask as NonNullable<TeamViewInjected['retireWorkflowTask']>,
      selectMemberModel: injected.selectMemberModel as NonNullable<TeamViewInjected['selectMemberModel']>,
      recheckRecovery: injected.recheckRecovery as NonNullable<TeamViewInjected['recheckRecovery']>,
      hooks: injected.hooks as TeamViewInjected['hooks'],
    }
  }
  return { runtime, bind, selection, team, board, request, retire, start, select, projections, baseline }
}

it('blocks source workflow resumption while retirement is in flight and shares unknown outcomes across bindings', async () => {
  const { bind, request, retire, start } = await recoveryBinding()
  const pending = Promise.withResolvers<RemoteResult<TeamWorkspaceView>>()
  retire.mockReturnValueOnce(pending.promise)
  const first = bind()
  const retiring = first.retireWorkflowTask(request)
  const second = bind()
  expect(await second.workflowCommands.start({ expectedRevision: 8, instanceId: INSTANCE })).not.toBeNull()
  expect(start).not.toHaveBeenCalled()
  pending.resolve({ ok: false, error: new RemoteError('TEAM_TASK_PERSISTENCE_UNCONFIRMED', 'Task flush unconfirmed.', { taskId: request.taskId }) })
  expect((await retiring).ok).toBe(false)
  expect(retire).toHaveBeenCalledExactlyOnceWith(SOURCE, request)
  const remounted = bind()
  expect(await remounted.workflowCommands.start({ expectedRevision: 8, instanceId: INSTANCE })).not.toBeNull()
  expect(start).not.toHaveBeenCalled()
  expect(remounted.hooks.recovery.getSnapshot().unconfirmed).toBe(true)
})

it('keeps recovery blocked until the source projection read matches the published source state', async () => {
  const { bind, request, retire, projections, team } = await recoveryBinding()
  retire.mockResolvedValueOnce({ ok: false,
    error: new RemoteError('TEAM_TASK_PERSISTENCE_UNCONFIRMED', 'Unknown task write.', { taskId: request.taskId }) })
  const commands = bind()
  await commands.retireWorkflowTask(request)
  projections.mockResolvedValueOnce({ ok: true, value: { kind: 'sequenced', asOfSeq: 21,
    values: { teamWorkspace: { ...team, revision: 9 }, agentTeam: { enabled: true, tasks: [] } } } })
  expect((await commands.recheckRecovery()).ok).toBe(false)
  expect(commands.hooks.recovery.getSnapshot().unconfirmed).toBe(true)
  expect((await commands.recheckRecovery()).ok).toBe(true)
  expect(projections).toHaveBeenNthCalledWith(1, { sessionId: SOURCE })
  expect(projections).toHaveBeenNthCalledWith(2, { sessionId: SOURCE })
  expect(commands.hooks.recovery.getSnapshot().unconfirmed).toBe(false)
})

it('forwards the explicit member budget and permits another selection after an ordinary model refusal', async () => {
  const { bind, selection, select } = await recoveryBinding()
  select.mockResolvedValueOnce({ ok: false, error: new RemoteError('subagent/model-unavailable', 'Model unavailable.', { childSessionId: OTHER }) })
  const commands = bind()
  expect((await commands.selectMemberModel(OTHER, selection)).ok).toBe(false)
  expect(commands.hooks.recovery.getSnapshot().unconfirmed).toBe(false)
  expect((await commands.selectMemberModel(OTHER, selection)).ok).toBe(true)
  expect(select).toHaveBeenNthCalledWith(1, { childSessionId: OTHER, ...selection })
  expect(select).toHaveBeenNthCalledWith(2, { childSessionId: OTHER, ...selection })
})

it('does not unlock an unknown member model write when only the unrelated root projections can be read', async () => {
  const { bind, selection, select, projections, baseline } = await recoveryBinding()
  select.mockResolvedValueOnce({ ok: false,
    error: new RemoteError('subagent/model-selection-unconfirmed', 'Member model write unconfirmed.', { childSessionId: OTHER }) })
  projections.mockImplementation(async ({ sessionId }) => sessionId === SOURCE
    ? { ok: true, value: baseline }
    : { ok: false, error: new RemoteError('session/not-found', 'Member state unavailable.', { sessionId: OTHER }) })
  const commands = bind()
  expect((await commands.selectMemberModel(OTHER, selection)).ok).toBe(false)
  expect(commands.hooks.recovery.getSnapshot().unconfirmed).toBe(true)
  expect((await commands.recheckRecovery()).ok).toBe(false)
  expect(commands.hooks.recovery.getSnapshot().unconfirmed).toBe(true)
})
