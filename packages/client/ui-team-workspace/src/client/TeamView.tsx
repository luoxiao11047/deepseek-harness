/** Bind framework-owned roster and Session data to conversation views. */
import { useMemo } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamActivityEntry, TeamWorkspaceView } from '@deepseek-ai/dsh-team-workspace/types'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamActivitySnapshot } from './activity.ts'
import type { NS } from './locales.ts'
import { TeamDefaultsAction } from './TeamDefaultsAction.tsx'
import type { TeamRosterSettings, TeamSettingsInjected } from './TeamSettings.tsx'
import { TeamWorkspace, type MemberRow, type TeamWorkspaceProps } from './TeamWorkspace.tsx'
import css from './TeamWorkspace.module.css'

/** Scope-owned read models and user commands for the Team view. */
export interface TeamViewInjected extends Pick<TeamWorkspaceProps, 'decide' | 'openSession' | 'retry' | 'loadOlder'> {
  hooks: { activity: HostObservable<TeamActivitySnapshot> } & TeamSettingsInjected['hooks']
  configureDefaults: (revision: number, defaults: TeamRosterSettings) => Promise<string | null>
  stop: () => Promise<string | null>
  releaseAssignment: NonNullable<TeamWorkspaceProps['releaseAssignment']>
}

type SetupProps = PropsRuntime<'conversation.hero.options'> & PropsLocale<typeof NS> & PropsRenderFactories & InjectFace<TeamViewInjected>
type ViewProps = PropsRuntime<'conversation.view'> & PropsLocale<typeof NS> & PropsRenderFactories & InjectFace<TeamViewInjected>
const EMPTY_TEAM: TeamWorkspaceView = { enabled: false, revision: 0, members: [] }

/**
 * Check whether a conversation may copy the currently saved profile roster.
 * @param team - conversation's current roster projection.
 * @param defaults - accepted profile settings.
 * @returns whether the global roster remains eligible for a first initialization.
 */
const eligibleDefaults = (team: TeamWorkspaceView, defaults: TeamRosterSettings | undefined): defaults is TeamRosterSettings =>
  team.revision === 0 && team.failure === undefined && defaults?.enabled === true && defaults.members.length > 0

/**
 * Read the model catalog, saved roster and execution state for the Team conversation view.
 * @param props - bound Session, global settings sources and team operations.
 * @returns the Team workspace or the reason it cannot be shown.
 */
export const TeamView = ({
  sessionId, useSession, useProjection, useSessions, useSessionStatus, useAccess, useActivity, useModelCatalog, useSavedTeam,
  configureDefaults, decide, openSession, retry, loadOlder, renderFactorySlot, stop, releaseAssignment, t,
}: ViewProps) => {
  const open = useSession(state => state.openState)
  const openError = useSession(state => state.openError)
  const child = useSession(state => state.subagent !== null)
  const coordinatorRunning = useSession(state => state.running)
  const projection = useProjection('teamWorkspace')
  const catalog = useModelCatalog(state => state)
  const defaults = useSavedTeam(state => state.status === 'ready' ? state.value : undefined)
  const { byId, projectionsBySession } = useSessions(state => state)
  const statuses = useSessionStatus(state => state)
  const activity = useActivity(state => state)
  const canConfigure = useAccess('teamWorkspace/configure')
  const canDecide = useAccess('teamWorkspace/decideReview')
  const canStop = useAccess('teamWorkspace/stop')
  const canRelease = useAccess('teamWorkspace/releaseAssignment')
  if (child) return <p className={css.page}>{t('team.child')}</p>
  if (openError !== null) return <p className={css.page} role="alert">{t('team.error', { message: openError.message })}</p>
  if (projection === undefined && open !== 'open') return <div className={css.page} role="status" aria-label={t('team.loading')}><StateDot state="ongoing" /></div>
  const team = projection ?? EMPTY_TEAM
  const latest = new Map<SessionId, NonNullable<TeamActivityEntry['executionState']>>()
  for (const entry of activity.entries) {
    if (entry.executionState !== undefined && !latest.has(entry.sourceSessionId)) latest.set(entry.sourceSessionId, entry.executionState)
  }
  const members = team.members.map((config): MemberRow => {
    const id = config.started === true ? config.sessionId : undefined
    const values = id === undefined ? undefined : projectionsBySession[id]?.values
    const model = values?.modelSelection?.next ?? config.model
    const group = catalog.value?.groups.find(group => group.id === model.provider)
    const known = group?.models.find(candidate => candidate.id === model.model)
    const observed = id === undefined ? undefined : statuses.get(id)
    const running = observed?.running ?? (id === undefined ? undefined : byId[id]?.running)
    const recorded = id === undefined ? undefined : latest.get(id)
    const state = id === undefined ? 'waiting'
      : running === true ? 'running'
        : observed?.completionFailed === true ? 'failed'
          : recorded !== undefined && (recorded !== 'running' || running !== false) ? recorded
            : values?.subagentTiming?.lastTurnCompleted === true ? 'completed' : 'idle'
    return {
      config, state, modelLabel: known === undefined ? `${model.provider}/${model.model}` : `${known.name} · ${group?.name ?? model.provider}`,
      unavailable: catalog.status === 'ready' && known === undefined,
    }
  })
  const showStop = team.enabled && canStop && (coordinatorRunning || members.some(member => member.state === 'running'))
  const applyDefaults = canConfigure && eligibleDefaults(team, defaults)
    ? () => configureDefaults(team.revision, defaults) : undefined
  return (
    <TeamWorkspace rootId={sessionId} team={team} members={members} activity={activity}
      decide={decide} openSession={openSession} retry={retry} loadOlder={loadOlder}
      renderFactorySlot={renderFactorySlot} canDecide={canDecide} t={t}
      {...applyDefaults === undefined ? {} : { applyDefaults }}
      {...showStop ? { stop } : {}}
      {...canRelease ? { releaseAssignment } : {}} />
  )
}

/**
 * Show the copied roster or offer to apply it to a pre-existing blank Session.
 * @param props - current Session, profile settings, and roster configuration command.
 * @returns the global roster action or active-team indicator, when available.
 */
export const TeamSetup = ({ t, useSession, useAccess, useProjection, useSavedTeam, configureDefaults }: SetupProps) => {
  const rootReady = useSession(state => state.openState === 'open' && state.subagent === null)
  const allowed = useAccess('teamWorkspace/configure')
  const team = useProjection('teamWorkspace') ?? EMPTY_TEAM
  const defaults = useSavedTeam(state => state.status === 'ready' ? state.value : undefined)
  const applyRoster = useMemo(() => eligibleDefaults(team, defaults)
    ? () => configureDefaults(team.revision, defaults) : undefined, [configureDefaults, defaults, team])
  if (!rootReady) return null
  if (team.enabled) return <span className={css.meta} role="status">{t('team.configured')}</span>
  if (!allowed || applyRoster === undefined) return null
  return <TeamDefaultsAction applyDefaults={applyRoster} t={t} />
}
