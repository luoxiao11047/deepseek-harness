/** Profile-wide roster settings used to initialize new role teams. */
import { useCallback, useId, useRef, useState, type ChangeEvent, type MouseEvent, type SubmitEvent } from 'react'
import type { ModelProviderGroup, ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelCatalogState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import {
  Button, IconEditOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular, IconUsersOutlineRegular,
  IconArchiveOutlineRegular, IconPluginPinwheelOutlineRegular, Input, Modal, SegmentedTabs, StateDot, Switch, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamMemberConfig, TeamMemberId } from '@deepseek-ai/dsh-team-workspace/types'
import type { MemberCapabilities } from '@deepseek-ai/dsh-team-workspace/capabilities'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { NS } from './locales.ts'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { MemberResources } from './MemberResources.tsx'
import type { PendingMcpKey } from './mcp-auth.ts'
import css from './TeamWorkspace.module.css'

/** Settings values accepted by the Host's team-workspace form. */
export interface TeamRosterSettings {
  enabled: boolean
  members: TeamMemberConfig[]
}

type SaveResult = 'saved' | 'conflict' | 'failed'

/** Data and profile-save command for the agent settings page. */
export interface TeamSettingsProps extends PropsLocale<typeof NS>, Pick<PropsRenderFactories, 'renderFactorySlot'> {
  settings: ConfigFormSnapshot<TeamRosterSettings>
  catalog: ModelCatalogState
  /**
   * Store newly referenced credentials, then compare-and-set the complete roster.
   * @param revision - accepted form revision captured when the edit began.
   * @param settings - replacement profile settings containing credential references.
   * @param keys - new write-only values, retained by the editor after a failed save.
   * @returns whether the update succeeded, conflicted, or failed.
   */
  save: (revision: number, settings: TeamRosterSettings, keys?: readonly PendingMcpKey[]) => Promise<SaveResult>
}

/** Settings and catalog sources owned by their respective Client services. */
export interface TeamSettingsInjected extends Pick<TeamSettingsProps, 'save'> {
  hooks: {
    savedTeam: HostObservable<ConfigFormSnapshot<TeamRosterSettings>>
    modelCatalog: HostObservable<ModelCatalogState>
  }
}

type PanelProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & PropsRenderFactories & InjectFace<TeamSettingsInjected>
type Draft = Omit<TeamMemberConfig, 'model'> & { model: ModelSelection | null }
type Editor = { draft: Draft; savedModel?: ModelSelection; revision: number; keys: PendingMcpKey[] }
type EditorTab = 'basic' | 'prompt' | 'resources'
const EMPTY_ROSTER: TeamRosterSettings = { enabled: false, members: [] }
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

const TeamMemberActions = ({ member, controlsLocked, startEditing, startDeleting, t }: PropsLocale<typeof NS> & {
  member: TeamMemberConfig
  controlsLocked: boolean
  startEditing: (member: TeamMemberConfig, trigger: HTMLButtonElement) => void
  startDeleting: (member: TeamMemberConfig) => void
}) => {
  const edit = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    startEditing(member, event.currentTarget)
  }, [member, startEditing])
  const remove = useCallback(() => { startDeleting(member) }, [member, startDeleting])
  return (
    <div className={css.memberActions}>
      <Tooltip label={t('member.edit', { name: member.name })} portal>
        <Button size="sm" icon={<IconEditOutlineRegular />} aria-label={t('member.edit', { name: member.name })}
          disabled={controlsLocked} onClick={edit} />
      </Tooltip>
      <Tooltip label={t('member.delete', { name: member.name })} portal>
        <Button size="sm" icon={<IconTrashOutlineRegular />} aria-label={t('member.delete', { name: member.name })}
          disabled={controlsLocked} onClick={remove} />
      </Tooltip>
    </div>
  )
}

/**
 * Manage saved agent definitions and their automatic use for new conversations.
 * @param props - accepted profile settings, configured models and revision-fenced save.
 * @returns the agent settings page.
 */
export const TeamSettings = ({ settings, catalog, save, renderFactorySlot, t }: TeamSettingsProps) => {
  const switchHint = useId()
  const editorForm = useId()
  const [editor, setEditor] = useState<Editor | null>(null)
  const [editorTab, setEditorTab] = useState<EditorTab>('basic')
  const [deleting, setDeleting] = useState<{ member: TeamMemberConfig; revision: number } | null>(null)
  const [failure, setFailure] = useState<Exclude<SaveResult, 'saved'> | null>(null)
  const [saving, setSaving] = useState(false)
  const [resourceBusy, setResourceBusy] = useState(false)
  const lock = useRef(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const editorTrigger = useRef<HTMLButtonElement | null>(null)
  const groups = catalog.value?.groups ?? NO_GROUPS
  const { value, revision, writable } = settings

  const { enabled, members } = value ?? EMPTY_ROSTER
  const turnOnAvailable = members.some(member => member.enabled !== false)
  const controlsLocked = !writable || saving || editor !== null || deleting !== null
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
    || [editor.draft.name, editor.draft.role, editor.draft.instructions].some(text => text.trim() === '')

  /**
   * Save one profile update against the revision displayed for the action.
   * @param expected - revision captured by the action.
   * @param next - complete profile roster values.
   * @param keys - new credential references and values used by the roster.
   * @returns whether the Host accepted the update.
   */
  const persist = useCallback(async (expected: number, next: TeamRosterSettings, keys: readonly PendingMcpKey[] = []): Promise<boolean> => {
    if (!writable || lock.current) return false
    if (expected !== revision) {
      setFailure('conflict')
      return false
    }
    lock.current = true
    setSaving(true)
    setFailure(null)
    try {
      const result = keys.length === 0 ? await save(expected, next) : await save(expected, next, keys)
      if (result === 'saved') return true
      setFailure(result)
      return false
    } catch (_error) {
      setFailure('failed')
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
   */
  const startEditing = useCallback((source: TeamMemberConfig | undefined, trigger: HTMLButtonElement) => {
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
        model: modelAvailable(groups, defaultModel) ? defaultModel : null,
      },
      ...source === undefined ? {} : { savedModel: source.model },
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
    if (lock.current || resourceBusy) return
    setEditor(null)
    setFailure(null)
    const trigger = editorTrigger.current
    requestAnimationFrame(() => { (trigger?.isConnected === true ? trigger : addButton.current)?.focus() })
  }, [resourceBusy])

  /**
   * Add or update one agent while retaining the profile's enabled state.
   * @param event - roster form submission.
   */
  const saveMember = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (editor === null || selectedModel === null || invalid || editorStale || resourceBusy) return
    const { id, name, role, instructions, description, enabled: memberEnabled, capabilities } = editor.draft
    const { provider, model, reasoningEffort, contextBudget } = selectedModel
    const edited: TeamMemberConfig = {
      id, name: name.trim(), role: role.trim(), instructions: instructions.trim(),
      ...description?.trim() ? { description: description.trim() } : {},
      ...memberEnabled === undefined ? {} : { enabled: memberEnabled },
      ...capabilities === undefined ? {} : { capabilities },
      model: {
        provider, model,
        ...reasoningEffort === undefined ? {} : {
          reasoningEffort: reasoningEffort as NonNullable<TeamMemberConfig['model']['reasoningEffort']>,
        },
        ...contextBudget === undefined ? {} : { contextBudget: { ...contextBudget } },
      },
    }
    const updated = members.some(member => member.id === id)
      ? members.map(member => member.id === id ? edited : member)
      : [...members, edited]
    const headers = capabilities?.mcp.map(server => `${server.headers}\n${server.env}`).join('\n') ?? ''
    const keys = editor.keys.filter(key => headers.includes(`\${credential:${key.reference}}`))
    const nextEnabled = enabled && updated.some(member => member.enabled !== false)
    if (await persist(editor.revision, { enabled: nextEnabled, members: updated }, keys)) closeEditor()
  }

  /** Close the removal confirmation after its current action settles. */
  const closeDelete = useCallback(() => {
    if (lock.current) return
    setDeleting(null)
    setFailure(null)
  }, [])

  /** Remove one agent from future conversation defaults. */
  const deleteMember = useCallback(async () => {
    if (deleting === null || deletionStale) return
    const remaining = members.filter(member => member.id !== deleting.member.id)
    if (await persist(deleting.revision, { enabled: enabled && remaining.some(member => member.enabled !== false), members: remaining })) {
      closeDelete()
      requestAnimationFrame(() => { addButton.current?.focus() })
    }
  }, [closeDelete, deleting, deletionStale, enabled, members, persist])

  const addMember = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    startEditing(undefined, event.currentTarget)
  }, [startEditing])
  const startDeleting = useCallback((member: TeamMemberConfig) => {
    if (revision === undefined) return
    setFailure(null)
    setDeleting({ member, revision })
  }, [revision])
  const confirmDeletion = useCallback(() => { void deleteMember() }, [deleteMember])
  const toggleTeam = useCallback((next: boolean) => {
    if (revision !== undefined) void persist(revision, { enabled: next, members })
  }, [members, persist, revision])
  const changeName = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    changeDraft({ name: event.currentTarget.value })
  }, [changeDraft])
  const changeRole = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    changeDraft({ role: event.currentTarget.value })
  }, [changeDraft])
  const changeDescription = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    changeDraft({ description: event.currentTarget.value })
  }, [changeDraft])
  const toggleMember = useCallback((next: boolean) => { changeDraft({ enabled: next }) }, [changeDraft])

  if (settings.status === 'loading') {
    return <div role="status" aria-label={t('team.loading')}><StateDot state="ongoing" /></div>
  }
  if (settings.status !== 'ready' || value === undefined || revision === undefined) return <p>{t('settings.unavailable')}</p>

  const error = editorStale || deletionStale || failure === 'conflict' ? 'settings.conflict'
    : failure === 'failed' ? 'settings.saveFailed' : null

  return (
    <section className={css.settings} aria-label={t('settings.title')}>
      <div className={css.sectionHead}>
        <h1>{t('settings.title')}</h1>
        <Button ref={addButton} variant="outline" size="sm" icon={<IconPlusOutlineRegular />} disabled={controlsLocked}
          onClick={addMember}>{t('members.add')}</Button>
      </div>
      <div className={`${css.card} ${css.settingsSwitch} ${css.teamPolicy}`}>
        <div className={css.settingText}>
          <span>{t('settings.enable')}</span>
          <p id={switchHint} className={css.meta}>{t(turnOnAvailable ? 'settings.enableHint' : 'settings.enableEmpty')}</p>
        </div>
        <Switch checked={enabled} disabled={controlsLocked || !turnOnAvailable} label={t('settings.enable')} describedBy={switchHint}
          onChange={toggleTeam} />
      </div>
      <div className={css.coordinatorCard}>
        <span className={css.agentAvatar} aria-hidden="true"><IconUsersOutlineRegular size={20} /></span>
        <div className={css.coordinatorInfo}>
          <div className={css.agentHeading}><h2>{t('coordinator.name')}</h2><span className={css.memberStatus}>{t('coordinator.role')}</span></div>
          <p className={css.meta}>{t('coordinator.hint')}</p>
        </div>
      </div>
      {!writable && <p role="status" className={css.meta}>{t('settings.readOnly')}</p>}
      {error !== null && deleting === null && editor === null && <p role="alert" className={css.error}>{t(error)}</p>}
      {editor !== null && (
        <Modal open title={t(editor.savedModel ? 'editor.update' : 'editor.create')} closeLabel={t('close')} onClose={closeEditor}
          className={css.memberEditor ?? ''} contentClassName={css.memberEditorContent ?? ''} footer={(
            <>
              <Button disabled={saving || resourceBusy} onClick={closeEditor}>{t('cancel')}</Button>
              <Button form={editorForm} type="submit" variant="primary"
                disabled={saving || invalid || editorStale || !writable || resourceBusy}>{t('member.save')}</Button>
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
                  <label className={css.field}>{t('member.description')}<Input value={editor.draft.description ?? ''} readOnly={!writable}
                    onChange={changeDescription} /></label>
                  <label className={css.field}>{t('member.id')}<Input readOnly value={editor.draft.id} /></label>
                  <div className={css.settingsSwitch}>
                    <span>{t('member.enabled')}</span>
                    <Switch label={t('member.enabled')} checked={editor.draft.enabled !== false} disabled={!writable || resourceBusy}
                      onChange={toggleMember} />
                  </div>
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
                </section>
              </div>
              <div className={css.editorPanel} id={`${editorForm}-resources`} role="tabpanel"
                aria-labelledby={`${editorForm}-resources-tab`} hidden={editorTab !== 'resources'}>
                <MemberResources key={editor.draft.id} value={editor.draft.capabilities}
                  disabled={saving || !writable || editorStale || resourceBusy}
                  change={changeResources} busyChanged={setResourceBusy} t={t} />
              </div>
            </fieldset>
          </form>
        </Modal>
      )}
      {members.length === 0 ? <div className={css.agentsEmpty}><IconUsersOutlineRegular size={28} aria-hidden="true" />
        <p className={css.meta}>{t('members.empty')}</p></div> : (
        <ul className={css.agentGrid}>
          {members.map((member) => {
            const group = groups.find(group => group.id === member.model.provider)
            const known = group?.models.find(model => model.id === member.model.model)
            return (
              <li key={member.id} className={css.agentCard}>
                <div className={css.agentCardHeader}>
                  <div className={css.agentHeading}>
                    <span className={css.agentAvatar} aria-hidden="true">{Array.from(member.name)[0]}</span>
                    <div className={css.agentName}>
                      <h2>{member.name}</h2>
                      {member.role !== member.name && <span className={css.meta}>{member.role}</span>}
                    </div>
                  </div>
                  <span className={css.memberStatus}>{t(member.enabled === false ? 'member.disabled' : 'member.active')}</span>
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
                  {writable && <TeamMemberActions member={member} controlsLocked={controlsLocked}
                    startEditing={startEditing} startDeleting={startDeleting} t={t} />}
                </div>
              </li>
            )
          })}
        </ul>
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
    </section>
  )
}

/**
 * Read profile settings and the shared catalog through their framework hooks.
 * @param props - Global panel and injected profile data shares.
 * @returns the agent settings page.
 */
export const TeamAgentsPanel = ({ useSavedTeam, useModelCatalog, renderFactorySlot, save, t }: PanelProps) => (
  <div className={css.agentsPage}>
    <div className={css.agentsContent}>
      <TeamSettings settings={useSavedTeam(value => value)} catalog={useModelCatalog(value => value)}
        renderFactorySlot={renderFactorySlot} save={save} t={t} />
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
