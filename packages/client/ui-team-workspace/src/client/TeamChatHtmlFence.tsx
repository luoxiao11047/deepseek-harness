/** HTML page previews limited to recognized company assistant conversations. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { HocShare, PropsLocale, PropsRenderFactories, PropsRuntime, SlotMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import { TeamHtmlFence } from './TeamHtmlFence.tsx'
import type { NS } from './locales.ts'

type Props = PropsRuntime<'conversation.chat.markdown.fence'> & PropsRenderFactories & PropsLocale<typeof NS>
  & HocShare<SlotMap['conversation.chat.markdown.fence']>

/**
 * Show pages for a company root or a child recorded in its parent's roster, following the accepted preview preference.
 * @param props - existing fence, current Session and company membership projections.
 * @returns the company page preview, or the original fence outside company conversations.
 */
export const TeamChatHtmlFence = ({
  sessionId, useSession, useProjection, useSessions, lang, code, streaming, meta, children, renderFactorySlot, t,
}: Props) => {
  const child = useSession(state => state.subagent !== null)
  const current = useProjection('teamWorkspace')
  const rootId = useSessions(state => state.byId[sessionId]?.parentId)
  const employee = useSessions(state => rootId === undefined ? undefined : state.projectionsBySession[rootId]?.values.teamWorkspace?.members
    .find(member => member.sessionId === sessionId))
  if (child ? employee === undefined : current?.enabled !== true && current?.manager === undefined) return children
  return <TeamHtmlFence fence={{ lang, code, streaming, meta }} renderFactorySlot={renderFactorySlot} t={t}>
    {children}
  </TeamHtmlFence>
}
