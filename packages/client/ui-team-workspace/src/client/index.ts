/** Register profile roster settings and Session team presentation. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { MemberCapabilities } from '@deepseek-ai/dsh-team-workspace/capabilities'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamCompanyProfileSettings, TeamWorkspaceView } from '@deepseek-ai/dsh-team-workspace/types'
import { normalizeTeamProfileDefaults } from '@deepseek-ai/dsh-team-workspace/profile-composition'
import { createTeamActivity } from './activity.ts'
import { TeamChat, TeamFlowChat } from './TeamChat.tsx'
import { TeamChatHtmlFence } from './TeamChatHtmlFence.tsx'
import type { RecoveryResult, RecoveryState } from './WorkflowRecovery.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh, type TeamKey } from './locales.ts'
import { TeamSetup, TeamView, type TeamViewInjected } from './TeamView.tsx'
import { TeamAgentsPanel, TeamAgentsPanelIcon, type TeamSettingsInjected } from './TeamSettings.tsx'
import { TeamAuthor } from './TeamAuthor.tsx'
import { WorkflowSidebar, WorkflowSidebarOpen, WorkflowSidebarTab, WorkflowSidebarTitle } from './WorkflowSidebar.tsx'
import { parseWorkflowAddress, WORKFLOW_ADDRESS_PREFIX, WORKFLOW_SIDEBAR_ID, workflowAddress, workflowResourceProvider } from './workflow-sidebar.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Team view and profile settings copy. */
    'team-workspace': TeamKey
  }
}

/** Client framework and role-team services consumed by the registered views. */
export const inject = [
  'slots', 'locale', 'sessions', 'modelDirectories', 'configForms', 'remote', 'remote.teamWorkspace', 'remote.session', 'remote.subagents', 'uiSession.sessionStatus', 'uiSubagent', 'resources',
  'sidebarRight', 'sidebarRightTabs',
]

const SETTINGS_NAMESPACE = 'team-workspace'
const AGENTS_PANEL_ID = 'team-agents' as MainPanelId
const isAborted = (signal: AbortSignal): boolean => signal.aborted

/** Copy resource values into the JSON settings operation. */
const resourceValues = ({ skills, mcp }: MemberCapabilities) => ({
  skills: skills.map(skill => ({ ...skill, files: { ...skill.files } })),
  mcp: mcp.map(server => ({ ...server, args: [...server.args] })),
})

/**
 * Install the global Agents panel and bind Team views to their current Session.
 * @param ctx - Client Context with the declared services.
 */
export const apply = (ctx: Context): void => {
  ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }), 'ui-team-workspace: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.resources.register(workflowResourceProvider(ctx.sessions)), 'ui-team-workspace: workflow source Sessions')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: WORKFLOW_SIDEBAR_ID, kind: 'team-workflow', patterns: [`${WORKFLOW_ADDRESS_PREFIX}**`], priority: 'builtin',
    canOpen: address => parseWorkflowAddress(address) !== undefined,
    title: () => t('workflow.openProgress'),
  }), 'ui-team-workspace: workflow sidebar type')
  const form = ctx.configForms.get<TeamCompanyProfileSettings>(SETTINGS_NAMESPACE)
  const settingsSources: TeamSettingsInjected['hooks'] = { savedTeam: form, modelCatalog: ctx.modelDirectories.catalogSource }
  const uploadAvatar: NonNullable<TeamSettingsInjected['uploadAvatar']> = async (image, signal) => {
    const response = await ctx.remote.teamWorkspace.uploadAvatar(image, signal)
    if (!response.ok) throw new Error(response.error.message)
    return response.value
  }
  const validateWorkflow: NonNullable<TeamSettingsInjected['validateWorkflow']> = async (template) => {
    const response = await ctx.remote.teamWorkspace.validateWorkflowTemplate(template)
    return response.ok ? null : response.error.message
  }
  ctx.effect(() => ctx.resources.register<'team-avatar'>({
    protocol: 'team-avatar',
    async *open(address, { signal }): AsyncIterable<RemoteResult<string>> {
      const [scope, ...path] = new URL(address).pathname.slice(1).split('/').map(decodeURIComponent)
      const rootId = scope === 'session' ? path.shift() : undefined
      const [attachmentId, type] = path
      if (attachmentId === undefined || type === undefined || path.length !== 2 || !['profile', 'session'].includes(scope ?? '')
        || (scope === 'session' && !rootId) || isAborted(signal)) return
      const response = rootId === undefined
        ? await ctx.remote.teamWorkspace.readAvatar(attachmentId as AttachmentId, signal)
        : await ctx.remote.teamWorkspace.readSessionAvatar(rootId as SessionId, attachmentId as AttachmentId, signal)
      if (!response.ok) { yield response; return }
      if (isAborted(signal)) return
      const url = URL.createObjectURL(new Blob([response.value.data], { type }))
      try {
        yield { ok: true, value: url }
        if (!isAborted(signal)) await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => { resolve() }, { once: true })
        })
      } finally {
        URL.revokeObjectURL(url)
      }
    },
  }), 'ui-team-workspace: authorized avatar images')
  const save: TeamSettingsInjected['save'] = async (revision, value, keys = []) => {
    if (form.getSnapshot().revision !== revision) return 'conflict'
    if (!form.getSnapshot().writable) return 'failed'
    try {
      const results = await Promise.allSettled(keys.map(key => ctx.remote.credentials.set(key.reference, key.value)))
      if (results.some(result => result.status === 'rejected' || !result.value.ok)) return 'failed'
    } catch (_error) {
      return 'failed'
    }
    const members = value.members.map(({ model: { contextBudget, ...model }, capabilities, avatar, ...member }) => ({
      ...member, model: { ...model, ...contextBudget === undefined ? {} : { contextBudget: { ...contextBudget } } },
      ...avatar === undefined ? {} : { avatar: { ...avatar } },
      ...capabilities === undefined ? {} : { capabilities: resourceValues(capabilities) },
    }))
    const accepted = await form.mutate([
      { op: 'set', path: ['enabled'], value: value.enabled },
      { op: 'set', path: ['members'], value: members },
      ...(value.departments === undefined ? [] : [{ op: 'set' as const, path: ['departments'], value: value.departments.map(department => ({ ...department })) }]),
      ...(value.manager === undefined ? [] : [{ op: 'set' as const, path: ['manager'], value: {
        ...(value.manager.name === undefined ? {} : { name: value.manager.name }),
        ...(value.manager.instructions === undefined ? {} : { instructions: value.manager.instructions }),
        ...(value.manager.avatar === undefined ? {} : { avatar: { ...value.manager.avatar } }),
      } }]),
      ...(value.templates === undefined ? [] : [{ op: 'set' as const, path: ['templates'], value: value.templates.map(template => ({ ...template })) }]),
      ...(value.company === undefined ? [] : [{ op: 'set' as const, path: ['company'], value: { ...value.company } }]),
      ...(value.departmentProfiles === undefined ? [] : [{ op: 'set' as const, path: ['departmentProfiles'],
        value: value.departmentProfiles.map(({ capabilities, workflows, ...profile }) => ({
          ...profile,
          ...capabilities === undefined ? {} : { capabilities: resourceValues(capabilities) },
          ...workflows === undefined ? {} : { workflows: workflows.map(ref => ({ ...ref })) },
        })) }]),
    ], revision)
    if (accepted) return 'saved'
    return form.getSnapshot().revision === revision ? 'failed' : 'conflict'
  }
  ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NAMESPACE], () => ctx.slots.inject('main', function* () {
    yield ctx.slots.register({
      name: 'main', key: AGENTS_PANEL_ID, locale: NS,
      inject: (): TeamSettingsInjected => ({ hooks: settingsSources, save, uploadAvatar, validateWorkflow }),
    }, TeamAgentsPanel)
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: AGENTS_PANEL_ID, order: 5, label: () => t('settings.title'), locale: NS,
    }, TeamAgentsPanelIcon))
  })), 'ui-team-workspace: global agents panel')

  const activities = new WeakMap<SessionBinding, ReturnType<typeof createTeamActivity>>()
  const recoveries = new WeakMap<SessionBinding, { source: SnapshotStore<RecoveryState>; modelSessions: Set<SessionId> }>()
  const active = new Set<ReturnType<typeof createTeamActivity>>()
  ctx.effect(() => () => {
    for (const activity of active) activity.dispose()
    active.clear()
  }, 'ui-team-workspace: history reads')

  /**
   * Obtain the Session-owned history reader and bind commands to the exact root identity.
   * @param sessionId - current conversation.
   * @returns injected data and user commands for the rendered occurrence.
   */
  const bind = (sessionId: SessionId): TeamViewInjected => {
    const binding = ctx.sessions.binding(sessionId)
    const scope = ctx.sessions.scope(sessionId)
    if (binding === undefined || scope === undefined) throw new Error(`ui-team-workspace: Session ${sessionId} has no Client binding`)
    const projection = binding.session.projections.faceOf('teamWorkspace')
    const team = () => projection.getSnapshot() as TeamWorkspaceView | undefined
    let recovery = recoveries.get(binding)
    if (recovery === undefined) {
      recovery = { source: createSnapshotStore<RecoveryState>({ unconfirmed: false }), modelSessions: new Set() }
      recoveries.set(binding, recovery)
      scope.effect(() => () => { recoveries.delete(binding) }, 'ui-team-workspace: recovery outcome')
    }
    const recoveryState = recovery.source
    const recoveryModels = recovery.modelSessions
    const recoveryFailure = (message = t('workflowRecovery.unknown')): RecoveryResult => ({ ok: false, error: { message } })
    const blocked = (): string | null => {
      const current = recoveryState.getSnapshot()
      if (current.unconfirmed) return t('workflowRecovery.unknown')
      if (current.busy === true) return t('workflowRecovery.unavailable')
      return null
    }
    const markUnconfirmed = (message: string): void => {
      recoveryState.update((state) => { state.unconfirmed = true; state.message = message })
    }
    /** Re-read projections and require the bound source to reflect that read before allowing more actions. */
    const recheckRecovery = async (): Promise<RecoveryResult> => {
      if (recoveryState.getSnapshot().busy === true) return recoveryFailure(t('workflowRecovery.unavailable'))
      recoveryState.update((state) => { state.busy = true })
      try {
        const response = await ctx.remote.session.projections({ sessionId })
        if (!response.ok) return response
        const current = response.value
        if (current?.kind !== 'sequenced' || current.values.teamWorkspace === undefined || current.values.agentTeam === undefined
          || current.values.teamWorkspace.failure !== undefined || current.values.agentTeam.failure !== undefined) {
          return recoveryFailure(t('workflowRecovery.unavailable'))
        }
        const selections = await Promise.all([...recoveryModels].map(async childSessionId => ({
          sessionId: childSessionId, response: await ctx.remote.session.projections({ sessionId: childSessionId }),
        })))
        for (const selection of selections) {
          if (!selection.response.ok) return selection.response
          if (selection.response.value?.kind !== 'sequenced' || selection.response.value.values.modelSelection?.next == null) {
            return recoveryFailure(t('workflowRecovery.modelUnknown'))
          }
        }
        await ctx.sessions.refresh()
        if (ctx.sessions.binding(sessionId) !== binding
          || JSON.stringify(projection.getSnapshot()) !== JSON.stringify(current.values.teamWorkspace)
          || JSON.stringify(binding.session.projections.faceOf('agentTeam').getSnapshot()) !== JSON.stringify(current.values.agentTeam)) {
          return recoveryFailure(t('workflowRecovery.unavailable'))
        }
        const projected = ctx.sessions.list.getSnapshot().projectionsBySession
        if (selections.some(({ sessionId: childSessionId, response: selected }) => selected.ok
          && JSON.stringify(projected[childSessionId]?.values.modelSelection) !== JSON.stringify(selected.value?.values.modelSelection))) {
          return recoveryFailure(t('workflowRecovery.modelUnknown'))
        }
        recoveryModels.clear()
        recoveryState.set({ unconfirmed: false })
        return { ok: true, value: undefined }
      } catch (_readFailed) {
        return recoveryFailure(t('workflowRecovery.saveFailed'))
      } finally {
        recoveryState.update((state) => { state.busy = false })
      }
    }
    const openWorkflow = (): void => { ctx.sidebarRight.openResource(workflowAddress(sessionId)) }
    const revealAfter = (host: SessionId | undefined): void => {
      if (host !== undefined && ctx.sidebarRight.mounted.getSnapshot() === host) openWorkflow()
    }
    let activity = activities.get(binding)
    if (activity === undefined) {
      const reader = createTeamActivity(async (query, signal) => {
        const response = await ctx.remote.teamWorkspace.history(sessionId, query, signal)
        if (!response.ok) throw new Error(response.error.message)
        const children = (team()?.members ?? []).flatMap(({ sessionId: childId, started }) =>
          started === true && childId !== undefined ? [childId] : [])
        void Promise.all(children.map(id => ctx.sessions.refreshProjections(id))).catch((error: unknown) => {
          ctx.logger.warn('Cannot refresh team member details: %s', error)
        })
        return response.value
      }, () => team()?.enabled === true && binding.session.getSnapshot().subagent === null)
      activities.set(binding, reader)
      active.add(reader)
      scope.effect(() => () => {
        reader.dispose()
        activities.delete(binding)
        active.delete(reader)
      }, 'ui-team-workspace: Session history')
      activity = reader
    }
    return {
      hooks: { activity: activity.source, recovery: recoveryState, ...settingsSources },
      workflowCommands: {
        propose: async (request) => {
          if (blocked() !== null) return blocked()
          const response = await ctx.remote.teamWorkspace.proposeWorkflow(sessionId, request)
          return response.ok ? null : response.error.message
        },
        start: async (request) => {
          if (blocked() !== null) return blocked()
          const host = ctx.sidebarRight.mounted.getSnapshot()
          const response = await ctx.remote.teamWorkspace.startWorkflow(sessionId, request)
          if (response.ok) revealAfter(host)
          return response.ok ? null : response.error.message
        },
        decide: async (request) => {
          if (blocked() !== null) return blocked()
          const host = ctx.sidebarRight.mounted.getSnapshot()
          const response = await ctx.remote.teamWorkspace.decideNode(sessionId, request)
          if (response.ok && request.decision === 'approve') revealAfter(host)
          return response.ok ? null : response.error.message
        },
      },
      configureDefaults: async (expectedRevision, defaults) => {
        if (blocked() !== null) return blocked()
        const response = await ctx.remote.teamWorkspace.configure(sessionId, {
          expectedRevision, ...normalizeTeamProfileDefaults(defaults),
        })
        return response.ok ? null : response.error.message
      },
      decide: async (expectedRevision, reviewRevision, decision, feedback) => {
        if (blocked() !== null) return blocked()
        const host = ctx.sidebarRight.mounted.getSnapshot()
        const response = await ctx.remote.teamWorkspace.decideReview(sessionId, {
          expectedRevision, reviewRevision, decision, ...feedback === undefined ? {} : { feedback },
        })
        if (response.ok && decision === 'approve') revealAfter(host)
        return response.ok ? null : response.error.message
      },
      openWorkflow,
      stop: async () => {
        const response = await ctx.remote.teamWorkspace.stop(sessionId)
        return response.ok ? null : response.error.message
      },
      releaseAssignment: async (request) => {
        if (blocked() !== null) return blocked()
        const response = await ctx.remote.teamWorkspace.releaseAssignment(sessionId, request)
        return response.ok ? null : response.error.message
      },
      retireWorkflowTask: async (request) => {
        if (blocked() !== null) return recoveryFailure()
        recoveryState.update((state) => { state.busy = true })
        try {
          const response = await ctx.remote.teamWorkspace.retireWorkflowTask(sessionId, request)
          if (!response.ok) {
            if (response.error.code === 'TEAM_TASK_PERSISTENCE_UNCONFIRMED') {
              markUnconfirmed(response.error.message)
              await ctx.sessions.refresh()
            }
            return response
          }
          await ctx.sessions.refresh()
          return { ok: true, value: undefined }
        } catch (_outcomeUnknown) {
          const message = t('workflowRecovery.saveFailed')
          markUnconfirmed(message)
          return { ok: false, error: { code: 'TEAM_TASK_PERSISTENCE_UNCONFIRMED', message } }
        } finally {
          recoveryState.update((state) => { state.busy = false })
        }
      },
      selectMemberModel: async (childSessionId, selection) => {
        if (blocked() !== null) return recoveryFailure()
        if (team()?.members.some(member => member.sessionId === childSessionId && member.started === true) !== true) {
          return recoveryFailure(t('workflowRecovery.unavailable'))
        }
        recoveryState.update((state) => { state.busy = true })
        try {
          const response = await ctx.remote.subagents.selectModelByUser({ childSessionId, ...selection })
          if (!response.ok) {
            if (response.error.code === 'subagent/model-selection-unconfirmed') {
              recoveryModels.add(childSessionId)
              markUnconfirmed(response.error.message)
            }
            return response
          }
          await ctx.sessions.refresh()
          return { ok: true, value: undefined }
        } catch (_outcomeUnknown) {
          const message = t('workflowRecovery.saveFailed')
          recoveryModels.add(childSessionId)
          markUnconfirmed(message)
          return { ok: false, error: { code: 'subagent/model-selection-unconfirmed', message } }
        } finally {
          recoveryState.update((state) => { state.busy = false })
        }
      },
      recheckRecovery,
      openSession: (childSessionId) => {
        ctx.uiSubagent.openConversationAside(sessionId === childSessionId
          ? sessionId : { parentSessionId: sessionId, childSessionId, mode: 'continuable' })
      },
      retry: activity.retry,
      loadOlder: activity.loadOlder,
    }
  }
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view', id: 'team', order: 20, label: () => t('view'), locale: NS, inject: bind,
  }, TeamView))
  ctx.slots.inject('conversation.chat.after', () => ctx.slots.register({
    name: 'conversation.chat.after', id: 'team', locale: NS, inject: bind,
  }, TeamChat))
  ctx.slots.inject('conversation.chat.flow.interval', () => ctx.slots.register({
    name: 'conversation.chat.flow.interval', id: 'team', locale: NS, inject: bind,
  }, TeamFlowChat))
  ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
    name: 'conversation.hero.options', id: 'team', locale: NS, inject: bind,
  }, TeamSetup))
  ctx.slots.inject('conversation.chat.assistant.author', () => ctx.slots.register({
    name: 'conversation.chat.assistant.author', locale: NS, inject: () => ({ hooks: settingsSources }),
  }, TeamAuthor))
  ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
    name: 'conversation.chat.markdown.fence', key: 'html', id: '@deepseek-ai/dsh-client-ui-team-workspace/fence/html', locale: NS,
  }, TeamChatHtmlFence))
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities', id: 'team-workflow', locale: NS,
    inject: sessionId => ({ openWorkflow: () => { ctx.sidebarRight.openResource(workflowAddress(sessionId)) } }),
  }, WorkflowSidebarOpen))
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: WORKFLOW_SIDEBAR_ID, locale: NS,
    children: { 'team.workflow.progress': { kind: 'single', scope: 'session' } },
  }, WorkflowSidebarTab))
  ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: WORKFLOW_SIDEBAR_ID,
  }, WorkflowSidebarTitle))
  ctx.slots.inject('team.workflow.progress', () => ctx.slots.register({
    name: 'team.workflow.progress', locale: NS, inject: bind,
  }, WorkflowSidebar))
}
