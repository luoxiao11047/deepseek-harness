/** Profile-wide roster settings used to initialize new role teams. */
import { useCallback, useId, useMemo, useRef, useState, type ChangeEvent, type SubmitEvent } from 'react'
import type { ModelProviderGroup, ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelCatalogState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import {
  Button, IconUsersOutlineRegular, Input, Modal, SegmentedTabs, StateDot, Switch,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  TeamCompanyPolicy, TeamCompanyProfileSettings, TeamDepartmentConfig, TeamDepartmentId,
  TeamEmployeeConfig, TeamManagerConfig, TeamMemberId,
} from '@deepseek-ai/dsh-team-workspace/types'
import { resolveTeamMemberCapabilities, resolveTeamProfile } from '@deepseek-ai/dsh-team-workspace/profile-composition'
import { validateCapabilities, type MemberCapabilities } from '@deepseek-ai/dsh-team-workspace/capabilities'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { NS } from './locales.ts'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { MemberResources } from './MemberResources.tsx'
import { TeamDepartments } from './TeamDepartments.tsx'
import { AvatarEditor, type AvatarResourceHook, type UploadAvatar } from './MemberAvatar.tsx'
import { ManagerEditor } from './ManagerEditor.tsx'
import { TeamWorkflows, type ValidateWorkflowTemplate } from './TeamWorkflows.tsx'
import { CompanyExamples } from './CompanyExamples.tsx'
import { CompanyPolicyEditor } from './CompanyPolicyEditor.tsx'
import { mcpTemplateValues, type PendingMcpKey } from './mcp-auth.ts'
import css from './TeamWorkspace.module.css'

type SaveResult = 'saved' | 'conflict' | 'failed'
type SaveFailure = Exclude<SaveResult, 'saved'> | null

/** Data and profile-save command for the agent settings page. */
export interface TeamSettingsProps extends PropsLocale<typeof NS>, Pick<PropsRenderFactories, 'renderFactorySlot'> {
  settings: ConfigFormSnapshot<TeamCompanyProfileSettings>
  catalog: ModelCatalogState
  useResource?: AvatarResourceHook | undefined
  uploadAvatar?: UploadAvatar | undefined
  validateWorkflow?: ValidateWorkflowTemplate | undefined
  /**
   * Store newly referenced credentials, then compare-and-set the complete roster.
   * @param revision - accepted form revision captured when the edit began.
   * @param settings - replacement profile settings containing credential references.
   * @param keys - new write-only values, retained by the editor after a failed save.
   * @returns whether the update succeeded, conflicted, or failed.
   */
  save: (revision: number, settings: TeamCompanyProfileSettings, keys?: readonly PendingMcpKey[]) => Promise<SaveResult>
}

/** Settings and catalog sources owned by their respective Client services. */
export interface TeamSettingsInjected extends Pick<TeamSettingsProps, 'save' | 'uploadAvatar' | 'validateWorkflow'> {
  hooks: {
    savedTeam: HostObservable<ConfigFormSnapshot<TeamCompanyProfileSettings>>
    modelCatalog: HostObservable<ModelCatalogState>
  }
}

type PanelProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & PropsRenderFactories & InjectFace<TeamSettingsInjected>
type Draft = Omit<TeamEmployeeConfig, 'model' | 'departmentId' | 'avatar'> & {
  model: ModelSelection | null
  departmentId?: TeamDepartmentId | undefined
  avatar?: TeamEmployeeConfig['avatar']
}
type Editor = { draft: Draft; savedModel?: ModelSelection; savedAvatar?: TeamEmployeeConfig['avatar']; revision: number; keys: PendingMcpKey[] }
type EditorTab = 'basic' | 'prompt' | 'resources'
type PageTab = 'agents' | 'departments' | 'workflows' | 'examples'
const EMPTY_ROSTER: TeamCompanyProfileSettings = { enabled: false, members: [] }
const NO_DEPARTMENTS: readonly TeamDepartmentConfig[] = []
const NO_GROUPS: readonly ModelProviderGroup[] = []
const CONTEXT_WINDOWS = [16_000, 32_000, 64_000, 128_000, 256_000, 512_000, 1_000_000, 2_000_000] as const

/**
 * Display token capacity using exact decimal K/M units.
 * @param tokens - context capacity in tokens.
 * @returns compact capacity without rounding a saved value.
 */
const formatContextWindow = (tokens: number): string => {
  if (tokens % 1_000_000 === 0) return `${tokens / 1_000_000}M`
  if (tokens % 1_000 === 0) return `${tokens / 1_000}K`
  return String(tokens)
}

/**
 * Check the exact provider and model pair against the shared Host catalog.
 * @param groups - available providers and their models.
 * @param selection - the selected model, or null for an empty choice.
 * @returns whether the selection can be saved as a new model route.
 */
const modelAvailable = (groups: readonly ModelProviderGroup[], selection: ModelSelection | null): boolean =>
  selection !== null && groups.some(group => group.id === selection.provider && group.models.some(model => model.id === selection.model))

/**
 * Focus the opened editor without focusing an input on touch devices.
 * @param element - editor container.
 */
const focusEditor = (element: HTMLFieldSetElement | null) => { element?.focus() }

/** Use the same personal fields for the effective preview and the eventual save. */
const profileMember = (
  { id, name, role, instructions, description, departmentId, enabled, capabilities, avatar }: Draft,
  { provider, model, reasoningEffort, contextBudget }: ModelSelection,
): TeamEmployeeConfig => ({
  id, name: name.trim(), role: role.trim(), instructions: instructions.trim(),
  ...description?.trim() ? { description: description.trim() } : {},
  ...departmentId === undefined ? {} : { departmentId },
  ...avatar === undefined ? {} : { avatar },
  ...enabled === undefined ? {} : { enabled },
  ...capabilities === undefined ? {} : { capabilities },
  model: {
    provider, model,
    ...reasoningEffort === undefined ? {} : { reasoningEffort: reasoningEffort as NonNullable<TeamEmployeeConfig['model']['reasoningEffort']> },
    ...contextBudget === undefined ? {} : { contextBudget: { ...contextBudget } },
  },
})

/**
 * Manage saved agent definitions and their automatic use for new conversations.
 * @param props - accepted profile settings, configured models and revision-fenced save.
 * @returns the agent settings page.
 */
export const TeamSettings = ({
  settings, catalog, save, renderFactorySlot, uploadAvatar, useResource, validateWorkflow, t,
}: TeamSettingsProps) => {
  const sections = useId()
  const switchHint = useId()
  const editorForm = useId()
  const [pageTab, setPageTab] = useState<PageTab>('agents')
  const [editor, setEditor] = useState<Editor | null>(null)
  const [managerBusy, setManagerBusy] = useState(false)
  const [examplesBusy, setExamplesBusy] = useState(false)
  const [editorTab, setEditorTab] = useState<EditorTab>('basic')
  const [deleting, setDeleting] = useState<{ member: TeamEmployeeConfig; revision: number } | null>(null)
  const [failure, setFailure] = useState<SaveFailure>(null)
  const [companyFailure, setCompanyFailure] = useState<SaveFailure>(null)
  const [saving, setSaving] = useState(false)
  const [resourceBusy, setResourceBusy] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const lock = useRef(false)
  const departmentsPanel = useRef<HTMLDivElement>(null)
  const editorTrigger = useRef<HTMLButtonElement | null>(null)
  const groups = catalog.value?.groups ?? NO_GROUPS
  const { value, revision, writable } = settings

  const { enabled, members, manager } = value ?? EMPTY_ROSTER
  const departments = value?.departments ?? NO_DEPARTMENTS
  const departmentNames = new Map(departments.map(department => [department.id, department.name]))
  const turnOnAvailable = members.some(member => member.enabled !== false)
  const controlsLocked = !writable || saving || editor !== null || deleting !== null || managerBusy || examplesBusy
  const editingLeader = departments.find(department => department.leaderMemberId === editor?.draft.id && editor !== null)
  const selectedModel = editor?.draft.model ?? null
  const selectedCatalogModel = selectedModel === null ? undefined
    : groups.find(group => group.id === selectedModel.provider)?.models.find(model => model.id === selectedModel.model)
  const efforts = selectedCatalogModel?.reasoning?.efforts
  const selectedEffort = selectedModel?.reasoningEffort
  const unavailableEffort = selectedEffort !== undefined && !efforts?.some(effort => effort.id === selectedEffort)
  const context = selectedCatalogModel?.context
  const outputReserve = context?.defaultMaxTokens
  const contextAvailable = context !== undefined && outputReserve !== undefined
  const selectedContext = selectedModel?.contextBudget?.contextWindow
  const windows = !contextAvailable ? [] : [...new Set([...CONTEXT_WINDOWS, context.contextWindow])]
    .filter(window => window <= context.contextWindow && window > outputReserve).sort((a, b) => a - b)
  const compatibleContext = selectedContext === undefined || contextAvailable
    && selectedContext <= context.contextWindow && selectedContext > outputReserve
  const unlistedContext = selectedContext !== undefined && !windows.includes(selectedContext)
  const saved = editor?.savedModel
  const retainsSavedContext = saved !== undefined && selectedModel?.provider === saved.provider
    && selectedModel.model === saved.model && selectedContext === saved.contextBudget?.contextWindow
  const retainsSaved = saved !== undefined && selectedModel?.provider === saved.provider
    && selectedModel.model === saved.model && selectedModel.reasoningEffort === saved.reasoningEffort
    && selectedContext === saved.contextBudget?.contextWindow
  const validModel = retainsSaved || modelAvailable(groups, selectedModel)
  const invalidContext = !compatibleContext && !retainsSavedContext
  const editorStale = editor !== null && editor.revision !== revision
  const deletionStale = deleting !== null && deleting.revision !== revision
  const invalid = editor === null || !validModel || invalidContext
    || editor.draft.departmentId !== undefined && !departmentNames.has(editor.draft.departmentId)
    || editingLeader !== undefined && (editor.draft.enabled === false || editor.draft.departmentId !== editingLeader.id)
    || [editor.draft.name, editor.draft.role, editor.draft.instructions].some(text => text.trim() === '')
  const departmentProfile = value?.departmentProfiles?.find(profile => profile.departmentId === editor?.draft.departmentId)
  const departmentName = departmentProfile === undefined ? undefined : departmentNames.get(departmentProfile.departmentId)
  const companyGuidance = Boolean(value?.company?.instructions || value?.company?.knowledge)
  const departmentGuidance = Boolean(departmentProfile?.instructions || departmentProfile?.knowledge)
  const inheritedResources = departmentProfile?.capabilities
  const personalResources = editor?.draft.capabilities
  const hasInheritedResources = Boolean(inheritedResources?.skills.length || inheritedResources?.mcp.length)
  const effectiveResources = useMemo(() => {
    if (editorTab !== 'resources' || inheritedResources === undefined || !hasInheritedResources) return undefined
    try {
      return validateCapabilities(resolveTeamMemberCapabilities(inheritedResources, personalResources))
    } catch (_error) {
      return null
    }
  }, [editorTab, hasInheritedResources, inheritedResources, personalResources])
  const preview = useMemo(() => {
    if (value === undefined || editor === null || editorTab !== 'prompt' || editor.draft.model === null
      || !(companyGuidance || departmentGuidance)) return undefined
    const member = profileMember(editor.draft, editor.draft.model)
    if ([member.name, member.role, member.instructions].some(field => field === '')) return undefined
    const department = departments.find(row => row.id === member.departmentId)
    try {
      return resolveTeamProfile({ enabled: value.enabled, members: [member],
        ...value.company === undefined ? {} : { company: value.company },
        ...department === undefined ? {} : {
          departments: [{ id: department.id, name: department.name, responsibilities: department.responsibilities }],
        },
        ...departmentProfile === undefined ? {} : { departmentProfiles: [departmentProfile] },
        ...departmentProfile?.workflows === undefined || value.templates === undefined ? {} : { templates: value.templates },
      }).members[0]
    } catch (_error) {
      return null
    }
  }, [companyGuidance, departmentGuidance, departmentProfile, departments, editor, editorTab, value])

  /**
   * Save one profile update against the revision displayed for the action.
   * @param expected - revision captured by the action.
   * @param next - complete profile roster values.
   * @param keys - new credential references and values used by the roster.
   * @param report - setter for the form that owns save feedback.
   * @returns whether the Host accepted the update.
   */
  const persist = useCallback(async (
    expected: number, next: TeamCompanyProfileSettings, keys: readonly PendingMcpKey[] = [],
    report: (failure: SaveFailure) => void = setFailure,
  ): Promise<boolean> => {
    if (!writable || lock.current) return false
    if (expected !== revision) {
      report('conflict')
      return false
    }
    lock.current = true
    setSaving(true)
    report(null)
    try {
      const templateValues = keys.length === 0 ? [] : [...next.members, ...next.departmentProfiles ?? []]
        .flatMap(profile => profile.capabilities?.mcp.flatMap(mcpTemplateValues) ?? [])
      const configuredKeys = keys.filter(key => templateValues.some(text => text.includes(`\${credential:${key.reference}}`)))
      const result = configuredKeys.length === 0 ? await save(expected, next) : await save(expected, next, configuredKeys)
      if (result === 'saved') return true
      report(result)
      return false
    } catch (_error) {
      report('failed')
      return false
    } finally {
      lock.current = false
      setSaving(false)
    }
  }, [revision, save, writable])

  /**
   * Capture the form revision and move keyboard focus to the opened editor.
   * @param source - saved agent to edit, absent when adding a new agent.
   * @param trigger - initiating button to restore on close.
   * @param departmentId - initial department used when adding from a department.
   */
  const startEditing = useCallback((
    source: TeamEmployeeConfig | undefined, trigger: HTMLButtonElement, departmentId?: TeamDepartmentId,
  ) => {
    if (revision === undefined) return
    const defaultModel = catalog.value?.default ?? null
    editorTrigger.current = trigger
    setFailure(null)
    setResourceBusy(false)
    setEditorTab('basic')
    setEditor({
      revision,
      keys: [],
      draft: source ?? {
        id: randomUUID() as TeamMemberId,
        name: '',
        role: '',
        instructions: '',
        enabled: true,
        ...departmentId === undefined ? {} : { departmentId },
        model: modelAvailable(groups, defaultModel) ? defaultModel : null,
      },
      ...source === undefined ? {} : { savedModel: source.model, savedAvatar: source.avatar },
    })
  }, [catalog.value?.default, groups, revision])

  const memberId = editor?.draft.id

  /**
   * Merge changed fields into the edit without updating its revision.
   * @param fields - changes made locally to the agent.
   */
  const changeDraft = useCallback((fields: Partial<Draft>) => {
    setEditor(current => current === null || current.draft.id !== memberId
      ? current : { ...current, draft: { ...current.draft, ...fields } })
  }, [memberId])

  /**
   * Select an explicit thinking effort or restore the model's default behavior.
   * @param effort - Adapter-owned effort identity; empty follows the model default.
   */
  const changeEffort = (effort: string) => {
    if (selectedModel === null) return
    const model = { ...selectedModel }
    if (effort === '') delete model.reasoningEffort
    else model.reasoningEffort = effort
    changeDraft({ model })
  }

  /**
   * Retain the agent's context budget until the user explicitly changes it.
   * @param model - model and reasoning choice from the shared picker.
   */
  const changeModel = (model: ModelSelection) => {
    changeDraft({ model: selectedContext === undefined ? model : {
      ...model, contextBudget: { contextWindow: selectedContext },
    } })
  }

  /**
   * Set this agent's context budget or restore the model's default capacity.
   * @param window - selected token count; empty follows the model default.
   */
  const changeContext = (window: string) => {
    if (selectedModel === null) return
    const model = { ...selectedModel }
    if (window === '') delete model.contextBudget
    else model.contextBudget = { contextWindow: Number(window) }
    changeDraft({ model })
  }

  /**
   * Stage resource references and keep entered keys outside the persisted draft.
   * @param capabilities - resources belonging only to this member.
   * @param key - a new unique credential reference and its write-only value.
   */
  const changeResources = useCallback((capabilities: MemberCapabilities, key?: PendingMcpKey) => {
    setEditor(current => current === null || current.draft.id !== memberId ? current : {
      ...current, draft: { ...current.draft, capabilities },
      keys: key === undefined ? current.keys : [...current.keys.filter(item => item.reference !== key.reference), key],
    })
  }, [memberId])

  /** Close the editor and restore its initiating control. */
  const closeEditor = useCallback(() => {
    if (lock.current || resourceBusy || avatarBusy) return
    setEditor(null)
    setFailure(null)
    const trigger = editorTrigger.current
    requestAnimationFrame(() => { (trigger?.isConnected === true ? trigger : departmentsPanel.current)?.focus() })
  }, [avatarBusy, resourceBusy])

  /**
   * Add or update one agent while retaining the profile's enabled state.
   * @param event - roster form submission.
   */
  const saveMember = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (editor === null || selectedModel === null || invalid || editorStale || resourceBusy || avatarBusy) return
    const edited = profileMember(editor.draft, selectedModel)
    const { id } = edited
    const updated = members.some(member => member.id === id)
      ? members.map(member => member.id === id ? edited : member)
      : [...members, edited]
    const nextEnabled = enabled && updated.some(member => member.enabled !== false)
    if (await persist(editor.revision, { ...value, enabled: nextEnabled, members: updated }, editor.keys)) closeEditor()
  }

  /** Close the removal confirmation after its current action settles. */
  const closeDelete = useCallback(() => {
    if (lock.current) return
    setDeleting(null)
    setFailure(null)
  }, [])

  /** Remove one agent from future conversation defaults. */
  const deleteMember = useCallback(async () => {
    if (deleting === null || deletionStale || departments.some(department => department.leaderMemberId === deleting.member.id)) return
    const remaining = members.filter(member => member.id !== deleting.member.id)
    const nextEnabled = enabled && remaining.some(member => member.enabled !== false)
    if (await persist(deleting.revision, { ...value, enabled: nextEnabled, members: remaining })) {
      closeDelete()
      requestAnimationFrame(() => { departmentsPanel.current?.focus() })
    }
  }, [closeDelete, deleting, deletionStale, departments, enabled, members, persist, value])

  const addMember = useCallback((trigger: HTMLButtonElement, departmentId?: TeamDepartmentId) => {
    startEditing(undefined, trigger, departmentId)
  }, [startEditing])
  const startDeleting = useCallback((member: TeamEmployeeConfig) => {
    if (revision === undefined) return
    setFailure(null)
    setDeleting({ member, revision })
  }, [revision])
  const confirmDeletion = useCallback(() => { void deleteMember() }, [deleteMember])
  const toggleTeam = useCallback((next: boolean) => {
    if (revision !== undefined) void persist(revision, { ...value, enabled: next, members })
  }, [members, persist, revision, value])
  const changePageTab = useCallback((tab: PageTab) => {
    if (examplesBusy) return
    setPageTab(tab)
    setFailure(null)
  }, [examplesBusy])
  const openExamples = useCallback(() => { changePageTab('examples') }, [changePageTab])
  const clearFailure = useCallback(() => { setFailure(null) }, [])
  const changeName = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    changeDraft({ name: event.currentTarget.value })
  }, [changeDraft])
  const changeRole = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    changeDraft({ role: event.currentTarget.value })
  }, [changeDraft])
  const changeDescription = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    changeDraft({ description: event.currentTarget.value })
  }, [changeDraft])
  const changeDepartment = useCallback((event: ChangeEvent<HTMLSelectElement>) => {
    const departmentId = departments.find(department => department.id === event.currentTarget.value)?.id
    changeDraft({ departmentId })
  }, [changeDraft, departments])
  const toggleMember = useCallback((next: boolean) => { changeDraft({ enabled: next }) }, [changeDraft])
  const changeAvatar = useCallback((avatar: Draft['avatar']) => { changeDraft({ avatar }) }, [changeDraft])
  const saveManager = useCallback((expected: number, nextManager: TeamManagerConfig) => {
    if (value === undefined) return Promise.resolve(false)
    return persist(expected, { ...value, manager: nextManager })
  }, [value, persist])
  const saveCompany = useCallback((expected: number, company: TeamCompanyPolicy) => {
    if (value === undefined) return Promise.resolve(false)
    return persist(expected, { ...value, company }, [], setCompanyFailure)
  }, [value, persist])
  const clearCompanyFailure = useCallback(() => { setCompanyFailure(null) }, [])

  if (settings.status === 'loading') {
    return <div role="status" aria-label={t('team.loading')}><StateDot state="ongoing" /></div>
  }
  if (settings.status !== 'ready' || value === undefined || revision === undefined) return <p>{t('settings.unavailable')}</p>

  const error = editorStale || deletionStale || failure === 'conflict' ? 'settings.conflict'
    : failure === 'failed' ? 'settings.saveFailed' : null

  const agentsPanel = (
    <div className={css.settings} id={`${sections}-agents`} role="tabpanel" aria-labelledby={`${sections}-agents-tab`} hidden={pageTab !== 'agents'}>
      <div className={`${css.card} ${css.settingsSwitch} ${css.teamPolicy}`}>
        <div className={css.settingText}>
          <span>{t('settings.enable')}</span>
          <p id={switchHint} className={css.meta}>{t(turnOnAvailable ? 'settings.enableHint' : 'settings.enableEmpty')}</p>
        </div>
        <Switch checked={enabled} disabled={controlsLocked || !turnOnAvailable} label={t('settings.enable')} describedBy={switchHint}
          onChange={toggleTeam} />
      </div>
      <ManagerEditor manager={manager} revision={revision} stale={failure === 'conflict'} saving={saving}
        writable={writable} failed={failure === 'failed'} uploadAvatar={uploadAvatar} useResource={useResource} t={t}
        save={saveManager} reset={clearFailure} busyChanged={setManagerBusy} />
      <CompanyPolicyEditor company={value.company} revision={revision} writable={writable && !managerBusy} saving={saving}
        failure={companyFailure} save={saveCompany} reset={clearCompanyFailure} t={t} />
    </div>
  )

  const memberDialogs = (
    <>
      {editor !== null && (
        <Modal open title={t(editor.savedModel ? 'editor.update' : 'editor.create')} closeLabel={t('close')} onClose={closeEditor}
          className={css.memberEditor ?? ''} contentClassName={css.memberEditorContent ?? ''} footer={(
            <>
              <Button disabled={saving || resourceBusy || avatarBusy} onClick={closeEditor}>{t('cancel')}</Button>
              <Button form={editorForm} type="submit" variant="primary"
                disabled={saving || invalid || editorStale || !writable || resourceBusy || avatarBusy}>{t('member.save')}</Button>
            </>
          )}>
          <form id={editorForm} className={css.editorForm} onSubmit={(event) => { void saveMember(event) }}>
            <fieldset ref={focusEditor} tabIndex={-1} className={css.form} disabled={saving}>
              {error !== null && <p role="alert" className={css.error}>{t(error)}</p>}
              <SegmentedTabs label={t('editor.sections')} value={editorTab} size="sm" onChange={setEditorTab} items={[
                { value: 'basic', label: t('editor.basicTab'), id: `${editorForm}-basic-tab`, panelId: `${editorForm}-basic` },
                { value: 'prompt', label: t('editor.promptTab'), id: `${editorForm}-prompt-tab`, panelId: `${editorForm}-prompt` },
                { value: 'resources', label: t('editor.resourcesTab'), id: `${editorForm}-resources-tab`, panelId: `${editorForm}-resources` },
              ]} />
              <div className={css.editorPanel} id={`${editorForm}-basic`} role="tabpanel"
                aria-labelledby={`${editorForm}-basic-tab`} hidden={editorTab !== 'basic'}>
                <section className={css.editorSection} aria-label={t('editor.basic')}>
                  {uploadAvatar !== undefined && <AvatarEditor name={editor.draft.name} avatar={editor.draft.avatar}
                    savedAvatar={editor.savedAvatar} upload={uploadAvatar} useResource={useResource}
                    disabled={saving || !writable || editorStale || resourceBusy} busyChanged={setAvatarBusy}
                    change={changeAvatar} t={t} />}
                  <div className={css.basicGrid}>
                    <label className={css.field}>
                      {t('member.name')}
                      <Input required value={editor.draft.name} readOnly={!writable}
                        onChange={changeName} />
                    </label>
                    <label className={css.field}>
                      {t('member.role')}
                      <Input required value={editor.draft.role} readOnly={!writable}
                        onChange={changeRole} />
                    </label>
                  </div>
                  <label className={css.field}>{t('member.department')}
                    <select value={editor.draft.departmentId ?? ''}
                      disabled={saving || !writable || editorStale || resourceBusy || editingLeader !== undefined}
                      onChange={changeDepartment}>
                      <option value="">{t('member.noDepartment')}</option>
                      {departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
                    </select>
                  </label>
                  <label className={css.field}>{t('member.description')}<Input value={editor.draft.description ?? ''} readOnly={!writable}
                    onChange={changeDescription} /></label>
                  <label className={css.field}>{t('member.id')}<Input readOnly value={editor.draft.id} /></label>
                  <div className={css.settingsSwitch}>
                    <span>{t('member.enabled')}</span>
                    <Switch label={t('member.enabled')} checked={editor.draft.enabled !== false}
                      disabled={!writable || resourceBusy || editingLeader !== undefined}
                      onChange={toggleMember} />
                  </div>
                  {editingLeader !== undefined && <p className={css.meta}>{t('departments.leaderProtected')}</p>}
                </section>
                <section className={css.editorSection} aria-label={t('editor.model')}>
                  <h3>{t('editor.model')}</h3>
                  <div className={css.field}>
                    <span>{t('member.model')}</span>
                    {renderFactorySlot('model.selection.catalog-picker', {
                      selection: selectedModel, disabled: saving || !writable,
                      onSelect: changeModel,
                    })}
                    {!validModel && (
                      <p className={css.meta} role="status">
                        {t(groups.some(group => group.models.length > 0) ? 'member.chooseModel' : 'member.configureModel')}
                      </p>
                    )}
                  </div>
                  <div className={css.basicGrid}>
                    <label className={css.field}>
                      {t('member.reasoning')}
                      <select value={selectedEffort ?? ''} aria-label={t('member.reasoning')}
                        aria-describedby={!efforts?.length ? `${editorForm}-reasoning-hint` : undefined}
                        disabled={saving || !writable || editorStale || resourceBusy || !efforts?.length && selectedEffort === undefined}
                        onChange={(event) => { changeEffort(event.currentTarget.value) }}>
                        <option value="">{t('member.reasoningDefault')}</option>
                        {unavailableEffort && <option value={selectedEffort} disabled>
                          {t('member.reasoningUnavailable', { effort: selectedEffort })}
                        </option>}
                        {efforts?.map(effort => <option key={effort.id} value={effort.id}>{effort.name}</option>)}
                      </select>
                      {!efforts?.length && <span id={`${editorForm}-reasoning-hint`} className={css.meta}>
                        {t('member.reasoningUnsupported')}
                      </span>}
                    </label>
                    <label className={css.field}>
                      {t('member.contextWindow')}
                      <select value={selectedContext ?? ''} aria-label={t('member.contextWindow')}
                        aria-invalid={invalidContext || undefined}
                        aria-describedby={invalidContext ? `${editorForm}-context-error`
                          : !contextAvailable ? `${editorForm}-context-hint` : undefined}
                        disabled={saving || !writable || editorStale || resourceBusy || !contextAvailable && selectedContext === undefined}
                        onChange={(event) => { changeContext(event.currentTarget.value) }}>
                        <option value="">{t('member.contextDefault')}</option>
                        {unlistedContext && <option value={selectedContext} disabled={!compatibleContext}>
                          {compatibleContext ? formatContextWindow(selectedContext)
                            : t('member.contextUnavailable', { window: formatContextWindow(selectedContext) })}
                        </option>}
                        {windows.map(window => <option key={window} value={window}>{formatContextWindow(window)}</option>)}
                      </select>
                      {invalidContext ? <span id={`${editorForm}-context-error`} className={css.error} role="alert">
                        {t('member.contextIncompatible')}
                      </span> : !contextAvailable && <span id={`${editorForm}-context-hint`} className={css.meta}>
                        {t(context === undefined ? 'member.contextUnsupported' : 'member.contextOutputRequired')}
                      </span>}
                    </label>
                  </div>
                  <p className={css.meta}>{t('member.contextIndependent')}</p>
                </section>
              </div>
              <div className={css.editorPanel} id={`${editorForm}-prompt`} role="tabpanel"
                aria-labelledby={`${editorForm}-prompt-tab`} hidden={editorTab !== 'prompt'}>
                <section className={css.editorSection} aria-label={t('editor.prompt')}>
                  <label className={css.field}>
                    {t('member.instructions')}
                    <textarea className={css.textarea} rows={10} required value={editor.draft.instructions} readOnly={!writable}
                      onChange={(event) => { changeDraft({ instructions: event.currentTarget.value }) }} />
                  </label>
                  {(companyGuidance || departmentGuidance) && preview !== undefined && (preview === null
                    ? <p className={css.error} role="alert">{t('composition.previewFailed')}</p>
                    : <div className={css.form}>
                      <label className={css.field}>{t('composition.instructions')}
                        <textarea className={css.textarea} rows={6} readOnly value={preview.instructions} />
                      </label>
                      <div className={`${css.actions} ${css.meta}`}>
                        {companyGuidance && <span>{t('company.policy')}</span>}
                        {departmentGuidance && departmentName !== undefined && (
                          <span>{t('composition.departmentSource', { name: departmentName })}</span>
                        )}
                        <span>{t('composition.personalInstructions')}</span>
                      </div>
                    </div>)}
                </section>
              </div>
              <div className={css.editorPanel} id={`${editorForm}-resources`} role="tabpanel"
                aria-labelledby={`${editorForm}-resources-tab`} hidden={editorTab !== 'resources'}>
                <MemberResources key={editor.draft.id} value={editor.draft.capabilities}
                  disabled={saving || !writable || editorStale || resourceBusy}
                  {...inheritedResources !== undefined && departmentName !== undefined && effectiveResources !== undefined
                    ? { preview: { inherited: inheritedResources, department: departmentName, effective: effectiveResources } }
                    : {}}
                  change={changeResources} busyChanged={setResourceBusy} t={t} />
              </div>
            </fieldset>
          </form>
        </Modal>
      )}
      {deleting !== null && (
        <Modal open tone="warning" title={t('settings.deleteTitle')} closeLabel={t('close')} onClose={closeDelete}
          footer={(
            <>
              <Button data-modal-autofocus disabled={saving} variant="outline" onClick={closeDelete}>{t('cancel')}</Button>
              <Button variant="primary" disabled={saving || deletionStale || !writable} onClick={confirmDeletion}>
                {t('settings.deleteTitle')}
              </Button>
            </>
          )}>
          <p className={css.prose}>{t('settings.deleteConfirm', { name: deleting.member.name })}</p>
          {enabled && members.length === 1 && <p className={css.meta}>{t('settings.deleteLast')}</p>}
          {error !== null && <p className={css.error} role="alert">{t(error)}</p>}
        </Modal>
      )}
    </>
  )

  return (
    <section className={css.settings} aria-label={t('settings.title')}>
      <div className={css.sectionHead}>
        <h1>{t('settings.title')}</h1>
      </div>
      <div inert={examplesBusy} aria-busy={examplesBusy}>
        <SegmentedTabs label={t('settings.title')} value={pageTab} size="sm" onChange={changePageTab} items={[
          { value: 'agents', label: t('settings.agentsTab'), id: `${sections}-agents-tab`, panelId: `${sections}-agents` },
          { value: 'departments', label: t('settings.departmentsTab'), id: `${sections}-departments-tab`, panelId: `${sections}-departments` },
          { value: 'workflows', label: t('workflow.title'), id: `${sections}-workflows-tab`, panelId: `${sections}-workflows` },
          { value: 'examples', label: t('examples.tab'), id: `${sections}-examples-tab`, panelId: `${sections}-examples` },
        ]} />
      </div>
      {!writable && <p role="status" className={css.meta}>{t('settings.readOnly')}</p>}
      {agentsPanel}
      <div id={`${sections}-departments`} role="tabpanel" aria-labelledby={`${sections}-departments-tab`}
        hidden={pageTab !== 'departments'} ref={departmentsPanel} tabIndex={-1}>
        {pageTab === 'departments' && <TeamDepartments settings={value} revision={revision} writable={writable}
          saving={saving} failure={failure} persist={persist} clearFailure={clearFailure}
          memberEditing={editor !== null || deleting !== null} catalog={catalog} useResource={useResource}
          startEditing={startEditing} startDeleting={startDeleting} addEmployee={addMember} t={t} />}
      </div>
      {memberDialogs}
      <div id={`${sections}-workflows`} role="tabpanel" aria-labelledby={`${sections}-workflows-tab`} hidden={pageTab !== 'workflows'}>
        {pageTab === 'workflows' && <TeamWorkflows settings={value} revision={revision} writable={writable}
          persist={persist} validate={validateWorkflow} browseExamples={openExamples} t={t} />}
      </div>
      <div id={`${sections}-examples`} role="tabpanel" aria-labelledby={`${sections}-examples-tab`} hidden={pageTab !== 'examples'}>
        {pageTab === 'examples' && <CompanyExamples settings={value} revision={revision} writable={writable}
          catalog={catalog} validate={validateWorkflow} persist={persist} renderFactorySlot={renderFactorySlot}
          busyChanged={setExamplesBusy} t={t} />}
      </div>
    </section>
  )
}

/**
 * Read profile settings and the shared catalog through their framework hooks.
 * @param props - Global panel and injected profile data shares.
 * @returns the agent settings page.
 */
export const TeamAgentsPanel = ({
  useSavedTeam, useModelCatalog, useResource, renderFactorySlot, save, uploadAvatar, validateWorkflow, t,
}: PanelProps) => (
  <div className={css.agentsPage}>
    <div className={css.agentsContent}>
      <TeamSettings settings={useSavedTeam(value => value)} catalog={useModelCatalog(value => value)}
        renderFactorySlot={renderFactorySlot} save={save} uploadAvatar={uploadAvatar} useResource={useResource}
        validateWorkflow={validateWorkflow} t={t} />
    </div>
  </div>
)

/**
 * Render the shared agent glyph for the sidebar's Agents entry.
 * @param props - Sidebar-owned icon size and selection state.
 * @returns Agent icon at the navigation entry's size.
 */
export const TeamAgentsPanelIcon = ({ size }: PropsRuntime<'sidebar.panellist'>) => (
  <IconUsersOutlineRegular size={size} />
)
