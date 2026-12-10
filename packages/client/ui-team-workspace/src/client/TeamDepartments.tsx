/** Edit departments within the revisioned profile roster. */
import { useCallback, useId, useRef, useState, type ChangeEvent, type MouseEvent, type SubmitEvent } from 'react'
import { Button, IconEditOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular, Input, Modal, SegmentedTabs, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ModelCatalogState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamCompanyProfileSettings, TeamDepartmentConfig, TeamDepartmentId, TeamDepartmentProfile, TeamEmployeeConfig } from '@deepseek-ai/dsh-team-workspace/types'
import type { MemberCapabilities } from '@deepseek-ai/dsh-team-workspace/capabilities'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { EmployeeRoster, type EmployeeRosterActions } from './EmployeeRoster.tsx'
import type { AvatarResourceHook } from './MemberAvatar.tsx'
import { DepartmentProfileEditor } from './DepartmentProfileEditor.tsx'
import { MemberResources } from './MemberResources.tsx'
import type { PendingMcpKey } from './mcp-auth.ts'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

type DepartmentAction = (department: TeamDepartmentConfig) => void
type AddEmployee = (trigger: HTMLButtonElement, department?: TeamDepartmentId) => void
type Edit = { department: TeamDepartmentConfig; revision: number } & (
  { kind: 'add' | 'edit'; profile: TeamDepartmentProfile; keys: PendingMcpKey[] } | { kind: 'delete' }
)
type EditTab = 'basic' | 'profile' | 'resources'

/** Omit unconfigured guidance and resource groups from the department’s saved profile. */
const configuredProfile = ({
  departmentId, instructions, knowledge, acceptanceCriteria, capabilities, workflows,
}: TeamDepartmentProfile): TeamDepartmentProfile => ({
  departmentId,
  ...(instructions?.trim() && { instructions: instructions.trim() }),
  ...(knowledge?.trim() && { knowledge: knowledge.trim() }),
  ...(acceptanceCriteria?.trim() && { acceptanceCriteria: acceptanceCriteria.trim() }),
  ...(capabilities !== undefined && (capabilities.skills.length > 0 || capabilities.mcp.length > 0) && { capabilities }),
  ...(workflows !== undefined && workflows.length > 0 && { workflows }),
})

type EmployeeControls = EmployeeRosterActions & {
  catalog: ModelCatalogState
  useResource?: AvatarResourceHook | undefined
  addEmployee: AddEmployee
  memberEditing: boolean
}

const DepartmentGroup = ({ department, members, writable, locked, edit, remove, catalog, useResource,
  startEditing, startDeleting, addEmployee, t }: PropsLocale<typeof NS> & Omit<EmployeeControls, 'memberEditing'> & {
    department?: TeamDepartmentConfig
    members: readonly TeamEmployeeConfig[]
    writable: boolean
    locked: boolean
    edit: DepartmentAction
    remove: DepartmentAction
  }) => {
  const heading = useId()
  const editDepartment = useCallback(() => { if (department !== undefined) edit(department) }, [department, edit])
  const deleteDepartment = useCallback(() => { if (department !== undefined) remove(department) }, [department, remove])
  const startAdding = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    addEmployee(event.currentTarget, department?.id)
  }, [addEmployee, department?.id])
  const hasMembers = members.length > 0
  const leader = members.find(member => member.id === department?.leaderMemberId && member.enabled !== false)
  const editLabel = department === undefined ? '' : t('departments.editAction', { name: department.name })
  const deleteLabel = department === undefined ? '' : t('departments.deleteAction', { name: department.name })
  return <section className={css.departmentGroup} aria-labelledby={heading}>
    <div className={css.sectionHead}>
      <h2 id={heading}>{department?.name ?? t('departments.unassigned')}</h2>
      {writable && <div className={css.actions}>
        {department !== undefined && <>
          <Tooltip label={editLabel} portal>
            <Button size="sm" icon={<IconEditOutlineRegular />} disabled={locked} aria-label={editLabel} onClick={editDepartment} />
          </Tooltip>
          <Tooltip label={hasMembers ? t('departments.deleteBlocked') : deleteLabel} portal>
            <Button size="sm" icon={<IconTrashOutlineRegular />} disabled={locked || hasMembers} aria-label={deleteLabel}
              onClick={deleteDepartment} />
          </Tooltip>
        </>}
        <Button size="sm" variant="outline" icon={<IconPlusOutlineRegular />} disabled={locked} onClick={startAdding}>{t('members.add')}</Button>
      </div>}
    </div>
    {department !== undefined && <>
      <p className={css.prose}>{department.responsibilities}</p>
      <p className={css.meta}>{leader === undefined ? t('departments.draft') : t('departments.ledBy', { name: leader.name })}</p>
    </>}
    <EmployeeRoster members={members} leader={leader?.id} catalog={catalog} writable={writable} locked={locked}
      useResource={useResource} startEditing={startEditing} startDeleting={startDeleting} t={t} />
  </section>
}

/**
 * Display and edit profile departments against the same revision as members.
 * @param props - accepted settings and the shared compare-and-set save command.
 * @returns the department editor and grouped roster cards.
 */
export const TeamDepartments = ({
  settings, revision, writable, saving, failure, persist, clearFailure, memberEditing, catalog,
  useResource, startEditing: startEditingEmployee, startDeleting: startDeletingEmployee, addEmployee, t,
}: PropsLocale<typeof NS> & EmployeeControls & {
  settings: TeamCompanyProfileSettings
  revision: number
  writable: boolean
  saving: boolean
  failure: 'conflict' | 'failed' | null
  persist: (revision: number, settings: TeamCompanyProfileSettings, keys?: readonly PendingMcpKey[]) => Promise<boolean>
  clearFailure: () => void
}) => {
  const formId = useId()
  const addButton = useRef<HTMLButtonElement>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [tab, setTab] = useState<EditTab>('basic')
  const [resourceBusy, setResourceBusy] = useState(false)
  const departments = settings.departments ?? []
  const departmentIds = new Set(departments.map(department => department.id))
  const members = new Map<TeamDepartmentId | undefined, TeamEmployeeConfig[]>()
  for (const member of settings.members) {
    const id = member.departmentId !== undefined && departmentIds.has(member.departmentId) ? member.departmentId : undefined
    const employees = members.get(id)
    if (employees === undefined) members.set(id, [member])
    else employees.push(member)
  }
  const unassigned = members.get(undefined) ?? []
  const stale = edit !== null && edit.revision !== revision
  const eligibleLeaders = edit === null ? [] : members.get(edit.department.id)?.filter(member => member.enabled !== false) ?? []
  const locked = saving || edit !== null || memberEditing
  const invalid = edit === null || edit.department.name.trim() === '' || edit.department.responsibilities.trim() === ''
  const error = stale || failure === 'conflict' ? 'settings.conflict' : failure === 'failed' ? 'settings.saveFailed' : null

  const startAdding = useCallback(() => {
    clearFailure()
    setTab('basic')
    const id = randomUUID() as TeamDepartmentId
    setEdit({ kind: 'add', department: { id, name: '', responsibilities: '' }, profile: { departmentId: id }, keys: [], revision })
  }, [clearFailure, revision])
  const startEditing = useCallback<DepartmentAction>((department) => {
    clearFailure()
    setTab('basic')
    const profile = settings.departmentProfiles?.find(row => row.departmentId === department.id) ?? { departmentId: department.id }
    setEdit({ kind: 'edit', department, profile, keys: [], revision })
  }, [clearFailure, revision, settings.departmentProfiles])
  const startDeleting = useCallback<DepartmentAction>((department) => {
    clearFailure()
    setEdit({ kind: 'delete', department, revision })
  }, [clearFailure, revision])
  const close = useCallback(() => {
    if (saving || resourceBusy) return
    clearFailure()
    setEdit(null)
  }, [clearFailure, resourceBusy, saving])
  const changeName = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const name = event.currentTarget.value
    setEdit(draft => draft === null ? null : { ...draft, department: { ...draft.department, name } })
  }, [])
  const changeResponsibilities = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    const responsibilities = event.currentTarget.value
    setEdit(draft => draft === null ? null : { ...draft, department: { ...draft.department, responsibilities } })
  }, [])
  /** Set the eligible leader or leave the department in draft. */
  const changeLeader = (event: ChangeEvent<HTMLSelectElement>) => {
    const leaderMemberId = eligibleLeaders.find(member => member.id === event.currentTarget.value)?.id
    setEdit((draft) => {
      if (draft === null) return null
      const department = { ...draft.department }
      delete department.leaderMemberId
      return { ...draft, department: { ...department, ...leaderMemberId === undefined ? {} : { leaderMemberId } } }
    })
  }
  const changeProfile = useCallback((fields: Partial<Omit<TeamDepartmentProfile, 'departmentId'>>) => {
    setEdit(draft => draft === null || draft.kind === 'delete' ? draft : { ...draft, profile: { ...draft.profile, ...fields } })
  }, [])
  const changeResources = useCallback((capabilities: MemberCapabilities, key?: PendingMcpKey) => {
    setEdit(draft => draft === null || draft.kind === 'delete' ? draft : {
      ...draft, profile: { ...draft.profile, capabilities },
      keys: key === undefined ? draft.keys : [...draft.keys.filter(item => item.reference !== key.reference), key],
    })
  }, [])
  const save = useCallback(async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (edit === null || edit.kind === 'delete' || invalid || stale || resourceBusy) return
    const { id, name, responsibilities, leaderMemberId } = edit.department
    const department = { id, name: name.trim(), responsibilities: responsibilities.trim(),
      ...leaderMemberId === undefined ? {} : { leaderMemberId } }
    const updated = edit.kind === 'add' ? [...departments, department]
      : departments.map(item => item.id === id ? department : item)
    const profile = configuredProfile(edit.profile)
    const configured = profile.instructions !== undefined || profile.knowledge !== undefined || profile.acceptanceCriteria !== undefined
      || profile.capabilities !== undefined || profile.workflows !== undefined
    const others = settings.departmentProfiles?.filter(item => item.departmentId !== id) ?? []
    const departmentProfiles = configured ? [...others, profile] : others
    const next = { ...settings, departments: updated,
      ...settings.departmentProfiles !== undefined || departmentProfiles.length > 0 ? { departmentProfiles } : {} }
    if (await persist(edit.revision, next, edit.keys)) setEdit(null)
  }, [departments, edit, invalid, persist, resourceBusy, settings, stale])
  const hasReferences = edit !== null && members.has(edit.department.id)
  const remove = useCallback(async () => {
    if (edit === null || hasReferences || stale) return
    const updated = departments.filter(item => item.id !== edit.department.id)
    const departmentProfiles = settings.departmentProfiles?.filter(item => item.departmentId !== edit.department.id)
    if (await persist(edit.revision, {
      ...settings, departments: updated, ...departmentProfiles === undefined ? {} : { departmentProfiles },
    })) {
      setEdit(null)
      requestAnimationFrame(() => { addButton.current?.focus() })
    }
  }, [departments, edit, hasReferences, persist, settings, stale])
  const confirmDelete = useCallback(() => { void remove() }, [remove])

  return <div className={css.settings}>
    <div className={css.settingsActions}>
      <Button ref={addButton} size="sm" variant="outline" icon={<IconPlusOutlineRegular />} disabled={!writable || locked}
        onClick={startAdding}>{t('departments.add')}</Button>
    </div>
    {edit === null && !memberEditing && error !== null && <p role="alert" className={css.error}>{t(error)}</p>}
    {departments.length === 0 && <p className={css.meta}>{t('departments.empty')}</p>}
    {departments.map(department => <DepartmentGroup key={department.id} department={department} members={members.get(department.id) ?? []}
      writable={writable} locked={locked} catalog={catalog} useResource={useResource} addEmployee={addEmployee}
      startEditing={startEditingEmployee} startDeleting={startDeletingEmployee} edit={startEditing} remove={startDeleting} t={t} />)}
    {(unassigned.length > 0 || departments.length === 0) && <DepartmentGroup members={unassigned}
      writable={writable} locked={locked} catalog={catalog} useResource={useResource} addEmployee={addEmployee}
      startEditing={startEditingEmployee} startDeleting={startDeletingEmployee} edit={startEditing} remove={startDeleting} t={t} />}
    {edit?.kind === 'delete' && (
      <Modal open tone="warning" title={t('departments.delete')} closeLabel={t('close')} onClose={close} footer={<>
        <Button data-modal-autofocus disabled={saving} variant="outline" onClick={close}>{t('cancel')}</Button>
        <Button variant="primary" disabled={saving || stale || !writable || hasReferences} onClick={confirmDelete}>
          {t('departments.delete')}
        </Button>
      </>}>
        <p className={css.prose}>{t('departments.deleteConfirm', { name: edit.department.name })}</p>
        {error !== null && <p role="alert" className={css.error}>{t(error)}</p>}
      </Modal>
    )}
    {edit !== null && edit.kind !== 'delete' && (
      <Modal open title={t(edit.kind === 'add' ? 'departments.add' : 'departments.edit')} closeLabel={t('close')} onClose={close}
        className={css.memberEditor ?? ''} contentClassName={css.memberEditorContent ?? ''} footer={<>
          <Button disabled={saving || resourceBusy} variant="outline" onClick={close}>{t('cancel')}</Button>
          <Button form={formId} type="submit" variant="primary" disabled={saving || stale || !writable || invalid || resourceBusy}>
            {t('departments.save')}
          </Button>
        </>}>
        <form id={formId} className={css.settings} onSubmit={(event) => { void save(event) }}>
          {error !== null && <p role="alert" className={css.error}>{t(error)}</p>}
          <SegmentedTabs label={t('editor.sections')} value={tab} size="sm" onChange={setTab} items={[
            { value: 'basic', label: t('editor.basicTab'), id: `${formId}-basic-tab`, panelId: `${formId}-basic` },
            { value: 'profile', label: t('departments.profile'), id: `${formId}-profile-tab`, panelId: `${formId}-profile` },
            { value: 'resources', label: t('editor.resourcesTab'), id: `${formId}-resources-tab`, panelId: `${formId}-resources` },
          ]} />
          <div className={css.settings} id={`${formId}-basic`} role="tabpanel" aria-labelledby={`${formId}-basic-tab`} hidden={tab !== 'basic'}>
            <label className={css.field}>{t('departments.name')}
              <Input required maxLength={200} value={edit.department.name} readOnly={saving || !writable} onChange={changeName} />
            </label>
            <label className={css.field}>{t('departments.responsibilities')}
              <textarea required maxLength={16384} className={css.textarea} rows={5} value={edit.department.responsibilities}
                readOnly={saving || !writable} onChange={changeResponsibilities} />
            </label>
            <label className={css.field}>{t('departments.leader')}
              <select value={edit.department.leaderMemberId ?? ''} disabled={saving || stale || !writable} onChange={changeLeader}>
                <option value="">{t('departments.noLeader')}</option>
                {eligibleLeaders.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
              </select>
            </label>
            <p className={css.meta}>{t('departments.leaderHint')}</p>
          </div>
          <div className={css.settings} id={`${formId}-profile`} role="tabpanel" aria-labelledby={`${formId}-profile-tab`} hidden={tab !== 'profile'}>
            <DepartmentProfileEditor profile={edit.profile} templates={settings.templates ?? []}
              disabled={saving || stale || !writable} change={changeProfile} t={t} />
          </div>
          <div className={css.settings} id={`${formId}-resources`} role="tabpanel" aria-labelledby={`${formId}-resources-tab`} hidden={tab !== 'resources'}>
            <p className={css.meta}>{t('departments.resourceHint')}</p>
            <MemberResources value={edit.profile.capabilities} disabled={saving || stale || !writable || resourceBusy}
              change={changeResources} busyChanged={setResourceBusy} t={t} />
          </div>
        </form>
      </Modal>
    )}
  </div>
}
