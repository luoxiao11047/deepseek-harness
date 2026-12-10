/** Identify an assistant message by its accepted company Session membership. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamSettingsInjected } from './TeamSettings.tsx'
import { MemberAvatar } from './MemberAvatar.tsx'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

type AuthorProps = PropsRuntime<'conversation.chat.assistant.author'> & PropsLocale<typeof NS>
  & InjectFace<Pick<TeamSettingsInjected, 'hooks'>>

/**
 * Render the name and picture for a root or employee assistant author.
 * @param props - assistant Session and current profile sources.
 * @returns the author row for a recognized company identity.
 */
export const TeamAuthor = ({ sessionId, useSession, useProjection, useSessions, useSavedTeam, useResource, t }: AuthorProps) => {
  const child = useSession(state => state.subagent !== null)
  const current = useProjection('teamWorkspace')
  const organization = useSavedTeam(state => state.status === 'ready' ? state.value : undefined)
  const rootId = useSessions(state => state.byId[sessionId]?.parentId)
  const employee = useSessions(state => rootId === undefined ? undefined : state.projectionsBySession[rootId]?.values.teamWorkspace?.members
    .find(member => member.sessionId === sessionId))
  if (!child) {
    if (current?.enabled !== true && current?.manager === undefined) return null
    const name = current.manager?.name ?? t('coordinator')
    const avatar = organization?.manager?.avatar ?? (organization === undefined ? current.manager?.avatar : undefined)
    const historical = organization === undefined
    return <div className={css.assistantAuthor} data-company-author="manager">
      <MemberAvatar name={name} avatar={avatar} rootId={historical ? sessionId : undefined} useResource={useResource} compact manager />
      <span>{name}</span>
    </div>
  }

  if (rootId === undefined || employee === undefined) return null
  const profile = organization?.members.find(member => member.id === employee.id)
  const name = employee.name
  return <div className={css.assistantAuthor} data-company-author={employee.id}>
    <MemberAvatar name={name} avatar={profile === undefined ? employee.avatar : profile.avatar}
      rootId={profile === undefined ? rootId : undefined} useResource={useResource} compact />
    <span>{name}</span>
  </div>
}
