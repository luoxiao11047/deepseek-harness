/** Employee cards reused by department and unassigned groups. */
import { useCallback, type MouseEvent } from 'react'
import type { ModelCatalogState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { TeamEmployeeConfig, TeamMemberId } from '@deepseek-ai/dsh-team-workspace/types'
import {
  Button, IconArchiveOutlineRegular, IconEditOutlineRegular, IconPluginPinwheelOutlineRegular,
  IconTrashOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { MemberAvatar, type AvatarResourceHook } from './MemberAvatar.tsx'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

/** Edit and delete actions provided by the profile roster owner. */
export interface EmployeeRosterActions {
  startEditing: (member: TeamEmployeeConfig, trigger: HTMLButtonElement) => void
  startDeleting: (member: TeamEmployeeConfig) => void
}

type RosterProps = PropsLocale<typeof NS> & EmployeeRosterActions & {
  catalog: ModelCatalogState
  writable: boolean
  locked: boolean
  useResource?: AvatarResourceHook | undefined
}

const EmployeeCard = ({ member, leading, catalog, writable, locked, useResource, startEditing, startDeleting, t }:
  RosterProps & { member: TeamEmployeeConfig; leading: boolean }) => {
  const edit = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    startEditing(member, event.currentTarget)
  }, [member, startEditing])
  const remove = useCallback(() => { startDeleting(member) }, [member, startDeleting])
  const group = catalog.value?.groups.find(group => group.id === member.model.provider)
  const known = group?.models.find(model => model.id === member.model.model)
  const editLabel = t('member.edit', { name: member.name })
  const deleteLabel = t('member.delete', { name: member.name })
  return <li className={css.agentCard}>
    <div className={css.agentCardHeader}>
      <div className={css.agentHeading}>
        <MemberAvatar name={member.name} avatar={member.avatar} useResource={useResource} />
        <div className={css.agentName}>
          <h3>{member.name}</h3>
          {member.role !== member.name && <span className={css.meta}>{member.role}</span>}
        </div>
      </div>
      <div className={css.actions}>
        {leading && <span className={css.memberStatus}>{t('departments.leader')}</span>}
        <span className={css.memberStatus}>{t(member.enabled === false ? 'member.disabled' : 'member.active')}</span>
      </div>
    </div>
    <p className={writable ? css.agentDescription : css.prose}>{member.description || member.instructions}</p>
    <div className={css.agentModel}>
      <span>{known?.name ?? member.model.model}</span><span className={css.meta}>{group?.name ?? member.model.provider}</span>
      {catalog.status === 'ready' && known === undefined && <span className={css.error}>{t('member.modelUnavailable')}</span>}
    </div>
    <div className={css.agentCardFooter}>
      <div className={css.resourceCounts}>
        <span><IconArchiveOutlineRegular size={14} />{t('member.skillCount', { count: member.capabilities?.skills.length ?? 0 })}</span>
        <span><IconPluginPinwheelOutlineRegular size={14} />{t('member.mcpCount', { count: member.capabilities?.mcp.length ?? 0 })}</span>
      </div>
      {writable && <div className={css.memberActions}>
        <Tooltip label={editLabel} portal>
          <Button size="sm" icon={<IconEditOutlineRegular />} aria-label={editLabel} disabled={locked} onClick={edit} />
        </Tooltip>
        <Tooltip label={leading ? t('departments.leaderProtected') : deleteLabel} portal>
          <Button size="sm" icon={<IconTrashOutlineRegular />} aria-label={deleteLabel} disabled={locked || leading} onClick={remove} />
        </Tooltip>
      </div>}
    </div>
  </li>
}

/**
 * Render the employee cards for one existing roster group.
 * @param props - group employees, saved lead, avatar reader and allowed actions.
 * @returns the grouped cards or the department's empty state.
 */
export const EmployeeRoster = ({ members, leader, ...props }: RosterProps & {
  members: readonly TeamEmployeeConfig[]
  leader?: TeamMemberId | undefined
}) => members.length === 0 ? <p className={css.meta}>{props.t('departments.noMembers')}</p> : <ul className={css.agentGrid}>
  {members.map(member => <EmployeeCard key={member.id} member={member} leading={member.id === leader} {...props} />)}
</ul>
