/** Role-attributed collaboration and requirements decisions in the main Chat view. */
import { useMemo } from 'react'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { TeamViewInjected } from './TeamView.tsx'
import { Activity, DeliveryReviews, type TeamWorkspaceProps } from './TeamWorkspace.tsx'
import { WorkflowProgress } from './WorkflowProgress.tsx'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

/** Plain Session data and commands shared by the Chat collaboration region. */
export type TeamChatContentProps = Pick<TeamWorkspaceProps,
  'rootId' | 'team' | 'activity' | 'decide' | 'canDecide' | 'openSession' | 'retry' | 'loadOlder' | 'profile' | 'useResource' | 'workflowCommands' | 't'>
  & Partial<Pick<PropsRenderFactories, 'renderFactorySlot'>> & { dialogue?: boolean }

type TeamChatProps = PropsRuntime<'conversation.chat.after'> & PropsRenderFactories & PropsLocale<typeof NS> & InjectFace<TeamViewInjected>
type TeamFlowChatProps = PropsRuntime<'conversation.chat.flow.interval'> & PropsRenderFactories & PropsLocale<typeof NS> & InjectFace<TeamViewInjected>

/**
 * Show member dialogue, pending reviews and workflow confirmations in the root transcript.
 * @param props - roster, bounded activity, current proposal and authorized user commands.
 * @returns the main Chat collaboration region, when the Session has a team or proposal.
 */
export const TeamChatContent = ({
  rootId, team, activity, decide, canDecide = false, openSession, retry, loadOlder, profile, useResource, workflowCommands,
  t, renderFactorySlot, dialogue = true,
}: TeamChatContentProps) => {
  if (team.review === undefined && team.delivery === undefined && team.failure === undefined && team.workflow === undefined
    && !team.templates?.length && (!team.enabled || !dialogue)) return null
  return (
    <div className={css.chat} data-team-chat="">
      {team.failure !== undefined && <p className={css.error} role="alert">{t('team.error', { message: team.failure })}</p>}
      <DeliveryReviews team={team} decide={decide} canDecide={canDecide} mode="pending" t={t}
        {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} />
      <WorkflowProgress team={team} commands={workflowCommands} mode="conversation" t={t} />
      {team.enabled && dialogue && <Activity rootId={rootId} members={team.members.map(config => ({ config }))} activity={activity}
        manager={team.manager} profile={profile} useResource={useResource} conversation
        {...renderFactorySlot === undefined ? {} : { renderFactorySlot }}
        openSession={openSession} retry={retry} loadOlder={loadOlder} t={t} />}
    </div>
  )
}

/**
 * Bind the current root Session's existing history reader and review permissions to Chat.
 * @param props - framework-owned Session hooks and the Team view's injected commands.
 * @returns collaboration content for a root Session; member Sessions keep their own transcript.
 */
export const TeamChat = ({
  sessionId, useSession, useProjection, useActivity, useSavedTeam, useResource, useAccess, decide,
  openSession, retry, loadOlder, renderFactorySlot, workflowCommands, t,
}: TeamChatProps) => {
  const child = useSession(state => state.subagent !== null)
  const team = useProjection('teamWorkspace')
  const activity = useActivity(state => state)
  const canDecide = useAccess('teamWorkspace/decideReview')
  const canPropose = useAccess('teamWorkspace/proposeWorkflow')
  const canStart = useAccess('teamWorkspace/startWorkflow')
  const canDecideNode = useAccess('teamWorkspace/decideNode')
  const profile = useSavedTeam(state => state.status === 'ready' ? state.value : undefined)
  if (child || team === undefined) return null
  return <TeamChatContent rootId={sessionId} team={team} activity={activity} decide={decide} canDecide={canDecide}
    profile={profile} useResource={useResource} workflowCommands={{
      ...canPropose ? { propose: workflowCommands.propose } : {},
      ...canStart ? { start: workflowCommands.start } : {},
      ...canDecideNode ? { decide: workflowCommands.decide } : {},
    }}
    openSession={openSession} retry={retry} loadOlder={loadOlder} renderFactorySlot={renderFactorySlot} dialogue={false} t={t} />
}

/**
 * Place real member messages between root content messages by their source time.
 * @param props - framework-owned half-open time interval and the shared Session history reader.
 * @returns flat dialogue rows in the main transcript scrollport.
 */
export const TeamFlowChat = ({ sessionId, from, until, first, useSession, useProjection, useActivity,
  openSession, retry, loadOlder, useSavedTeam, useResource, renderFactorySlot, t }: TeamFlowChatProps) => {
  const child = useSession(state => state.subagent !== null)
  const team = useProjection('teamWorkspace')
  const activity = useActivity(state => state)
  const profile = useSavedTeam(state => state.status === 'ready' ? state.value : undefined)
  const members = useMemo(() => team?.members.map(config => ({ config })) ?? [], [team?.members])
  if (child || team?.enabled !== true) return null
  return <Activity rootId={sessionId} members={members} activity={activity} conversation
    manager={team.manager} profile={profile} useResource={useResource} renderFactorySlot={renderFactorySlot}
    window={{ first, ...from === undefined ? {} : { from }, ...until === undefined ? {} : { until } }}
    openSession={openSession} retry={retry} loadOlder={loadOlder} t={t} />
}
