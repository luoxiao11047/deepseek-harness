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
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamWorkspaceView } from '@deepseek-ai/dsh-team-workspace/types'
import { createTeamActivity } from './activity.ts'
import { TeamChat, TeamTurnChat } from './TeamChat.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh, type TeamKey } from './locales.ts'
import { TeamSetup, TeamView, type TeamViewInjected } from './TeamView.tsx'
import { TeamAgentsPanel, TeamAgentsPanelIcon, type TeamRosterSettings, type TeamSettingsInjected } from './TeamSettings.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Team view and profile settings copy. */
    'team-workspace': TeamKey
  }
}

/** Client framework and role-team services consumed by the registered views. */
export const inject = [
  'slots', 'locale', 'sessions', 'modelDirectories', 'configForms', 'remote', 'remote.teamWorkspace', 'uiSession.sessionStatus', 'uiSubagent',
]

const SETTINGS_NAMESPACE = 'team-workspace'
const AGENTS_PANEL_ID = 'team-agents' as MainPanelId

/**
 * Install the global Agents panel and bind Team views to their current Session.
 * @param ctx - Client Context with the declared services.
 */
export const apply = (ctx: Context): void => {
  ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }), 'ui-team-workspace: dictionaries')
  const t = ctx.locale.bind(NS)
  const form = ctx.configForms.get<TeamRosterSettings>(SETTINGS_NAMESPACE)
  const settingsSources: TeamSettingsInjected['hooks'] = { savedTeam: form, modelCatalog: ctx.modelDirectories.catalogSource }
  const save: TeamSettingsInjected['save'] = async (revision, value, keys = []) => {
    if (form.getSnapshot().revision !== revision) return 'conflict'
    if (!form.getSnapshot().writable) return 'failed'
    try {
      const results = await Promise.allSettled(keys.map(key => ctx.remote.credentials.set(key.reference, key.value)))
      if (results.some(result => result.status === 'rejected')) return 'failed'
    } catch (_error) {
      return 'failed'
    }
    const members = value.members.map(({ model: { contextBudget, ...model }, capabilities, ...member }) => ({
      ...member, model: { ...model, ...contextBudget === undefined ? {} : { contextBudget: { ...contextBudget } } },
      ...capabilities === undefined ? {} : { capabilities: {
        skills: capabilities.skills.map(skill => ({ ...skill, files: { ...skill.files } })),
        mcp: capabilities.mcp.map(server => ({ ...server, args: [...server.args] })),
      } },
    }))
    const accepted = await form.mutate([
      { op: 'set', path: ['enabled'], value: value.enabled },
      { op: 'set', path: ['members'], value: members },
    ], revision)
    if (accepted) return 'saved'
    return form.getSnapshot().revision === revision ? 'failed' : 'conflict'
  }
  ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NAMESPACE], () => ctx.slots.inject('main', function* () {
    yield ctx.slots.register({
      name: 'main', key: AGENTS_PANEL_ID, locale: NS,
      inject: (): TeamSettingsInjected => ({ hooks: settingsSources, save }),
    }, TeamAgentsPanel)
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: AGENTS_PANEL_ID, order: 5, label: () => t('settings.title'), locale: NS,
    }, TeamAgentsPanelIcon))
  })), 'ui-team-workspace: global agents panel')

  const activities = new WeakMap<SessionBinding, ReturnType<typeof createTeamActivity>>()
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
      hooks: { activity: activity.source, ...settingsSources },
      configureDefaults: async (expectedRevision, defaults) => {
        const response = await ctx.remote.teamWorkspace.configure(sessionId, { expectedRevision, ...defaults })
        return response.ok ? null : response.error.message
      },
      decide: async (expectedRevision, reviewRevision, decision, feedback) => {
        const response = await ctx.remote.teamWorkspace.decideReview(sessionId, {
          expectedRevision, reviewRevision, decision, ...feedback === undefined ? {} : { feedback },
        })
        return response.ok ? null : response.error.message
      },
      stop: async () => {
        const response = await ctx.remote.teamWorkspace.stop(sessionId)
        return response.ok ? null : response.error.message
      },
      releaseAssignment: async (request) => {
        const response = await ctx.remote.teamWorkspace.releaseAssignment(sessionId, request)
        return response.ok ? null : response.error.message
      },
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
  ctx.slots.inject('conversation.chat.turn.after', () => ctx.slots.register({
    name: 'conversation.chat.turn.after', id: 'team', locale: NS, inject: bind,
  }, TeamTurnChat))
  ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
    name: 'conversation.hero.options', id: 'team', locale: NS, inject: bind,
  }, TeamSetup))
}
