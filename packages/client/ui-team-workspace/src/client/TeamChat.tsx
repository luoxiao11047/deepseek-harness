/** Role-attributed collaboration and requirements decisions in the main Chat view. */
import { useMemo } from 'react'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { TeamViewInjected } from './TeamView.tsx'
import { Activity, DeliveryReviews, type TeamWorkspaceProps } from './TeamWorkspace.tsx'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

/** Plain Session data and commands shared by the Chat collaboration region. */
export type TeamChatContentProps = Pick<TeamWorkspaceProps,
  'rootId' | 'team' | 'activity' | 'decide' | 'canDecide' | 'openSession' | 'retry' | 'loadOlder' | 't'>
  & Partial<Pick<PropsRenderFactories, 'renderFactorySlot'>> & { dialogue?: boolean }

type TeamChatProps = PropsRuntime<'conversation.chat.after'> & PropsRenderFactories & PropsLocale<typeof NS> & InjectFace<TeamViewInjected>
type TeamTurnChatProps = PropsRuntime<'conversation.chat.turn.after'> & PropsLocale<typeof NS> & InjectFace<TeamViewInjected>

/**
 * Show member dialogue and the complete revisioned proposal without repeating the root transcript.
 * @param props - roster, bounded activity, current proposal and authorized user commands.
 * @returns the main Chat collaboration region, when the Session has a team or proposal.
 */
export const TeamChatContent = ({
  rootId, team, activity, decide, canDecide = false, openSession, retry, loadOlder, t, renderFactorySlot, dialogue = true,
}: TeamChatContentProps) => {
  if (team.review === undefined && team.delivery === undefined && team.failure === undefined && (!team.enabled || !dialogue)) return null
  return (
    <div className={css.chat} data-team-chat="">
      {team.failure !== undefined && <p className={css.error} role="alert">{t('team.error', { message: team.failure })}</p>}
      <DeliveryReviews team={team} decide={decide} canDecide={canDecide} t={t}
        {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} />
      {team.enabled && dialogue && <Activity rootId={rootId} members={team.members.map(config => ({ config }))} activity={activity}
        conversation openSession={openSession} retry={retry} loadOlder={loadOlder} t={t} />}
    </div>
  )
}

/**
 * Bind the current root Session's existing history reader and review permissions to Chat.
 * @param props - framework-owned Session hooks and the Team view's injected commands.
 * @returns collaboration content for a root Session; member Sessions keep their own transcript.
 */
export const TeamChat = ({
  sessionId, useSession, useChat, useProjection, useActivity, useAccess, decide, openSession, retry, loadOlder, renderFactorySlot, t,
}: TeamChatProps) => {
  const child = useSession(state => state.subagent !== null)
  const team = useProjection('teamWorkspace')
  const activity = useActivity(state => state)
  const canDecide = useAccess('teamWorkspace/decideReview')
  const noTurns = useChat(state => state.timeline.turnOrder.length === 0)
  if (child || team === undefined) return null
  return <TeamChatContent rootId={sessionId} team={team} activity={activity} decide={decide} canDecide={canDecide}
    openSession={openSession} retry={retry} loadOlder={loadOlder} renderFactorySlot={renderFactorySlot} dialogue={noTurns} t={t} />
}

/**
 * Place real member messages beside the root Turn whose time interval contains them.
 * @param props - framework-owned Turn interval and the shared Session history reader.
 * @returns flat dialogue rows in the main transcript scrollport.
 */
export const TeamTurnChat = ({ sessionId, turn, nextTurn, first, useSession, useProjection, useActivity,
  openSession, retry, loadOlder, t }: TeamTurnChatProps) => {
  const child = useSession(state => state.subagent !== null)
  const team = useProjection('teamWorkspace')
  const activity = useActivity(state => state)
  const members = useMemo(() => team?.members.map(config => ({ config })) ?? [], [team?.members])
  if (child || team?.enabled !== true) return null
  return <Activity rootId={sessionId} members={members} activity={activity} conversation
    window={{ first, ...turn.start === undefined ? {} : { from: turn.start.time },
      ...nextTurn?.start === undefined ? {} : { until: nextTurn.start.time } }}
    openSession={openSession} retry={retry} loadOlder={loadOlder} t={t} />
}
