/** Profile-owned BPMN templates edited against the company settings revision. */
import { useCallback, useId, useRef, useState, type ChangeEvent } from 'react'
import { Button, IconArchiveOutlineRegular, IconEditOutlineRegular, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamCompanyProfileSettings, TeamWorkflowTemplate } from '@deepseek-ai/dsh-team-workspace/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { BpmnEditor } from './BpmnEditor.tsx'
import { createWorkflowXml, downloadBpmn, MAX_BPMN_IMPORT_BYTES } from './bpmn-diagram.ts'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

/** Host validation for imported and edited workflow templates. */
export type ValidateWorkflowTemplate = (template: TeamWorkflowTemplate) => Promise<string | null>

type Edit = { template: TeamWorkflowTemplate; revision: number; readOnly: boolean }

const TemplateCard = ({ template, revision, canSave, referenced, open, copy, t }: PropsLocale<typeof NS> & {
  template: TeamWorkflowTemplate
  revision: number
  canSave: boolean
  referenced: boolean
  open: (edit: Edit) => void
  copy: (name: string, xml: string) => void
}) => {
  const referenceHint = useId()
  const view = useCallback(() => { open({ template, revision, readOnly: true }) }, [open, template, revision])
  const edit = useCallback(() => {
    open({ template: { ...template, version: template.version + 1 }, revision, readOnly: false })
  }, [open, template, revision])
  const duplicate = useCallback(() => { copy(t('workflow.copyName', { name: template.name }), template.xml) }, [copy, template, t])
  const exportXml = useCallback(() => { downloadBpmn(template.name, template.xml) }, [template])
  return <li className={css.agentCard}>
    <div className={css.agentHeading}><h2>{template.name}</h2>
      <span className={css.meta}>{t('workflow.version', { version: template.version })}</span>
    </div>
    <div className={css.actions}>
      <Button size="sm" variant="outline" onClick={view}>{t('workflow.diagram')}</Button>
      {canSave && <>
        <Button size="sm" variant="outline" icon={<IconEditOutlineRegular />} disabled={referenced}
          aria-describedby={referenced ? referenceHint : undefined} onClick={edit}>{t('workflow.edit')}</Button>
        <Button size="sm" variant="outline" onClick={duplicate}>{t('workflow.copy')}</Button>
      </>}
      <Button size="sm" variant="outline" onClick={exportXml}>{t('workflow.export')}</Button>
    </div>
    {referenced && canSave && <p id={referenceHint} className={css.meta}>{t('workflow.referenced')}</p>}
  </li>
}

/**
 * Manage immutable workflow template versions used by new company Sessions.
 * @param props - current profile version and template validation/save commands.
 * @returns workflow template cards and the active editor.
 */
export const TeamWorkflows = ({ settings, revision, writable, persist, validate, browseExamples, t }: PropsLocale<typeof NS> & {
  settings: TeamCompanyProfileSettings
  revision: number
  writable: boolean
  persist: (revision: number, settings: TeamCompanyProfileSettings) => Promise<boolean>
  validate?: ValidateWorkflowTemplate | undefined
  browseExamples?: (() => void) | undefined
}) => {
  const input = useRef<HTMLInputElement>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState(false)
  const templates = settings.templates ?? []
  const references = new Set(settings.departmentProfiles?.flatMap(profile =>
    (profile.workflows ?? []).map(ref => `${ref.templateId}:${ref.version}`)))
  const canSave = writable && validate !== undefined
  const locked = importing || edit !== null

  /**
   * Open a new template with independent identity, including a copy of a prior version.
   * @param name - initial template title.
   * @param xml - supplied process or empty content for the default canvas.
   */
  const create = useCallback((name: string, xml = '') => {
    setEdit({ template: { id: randomUUID(), version: 1, name, xml }, revision, readOnly: false })
  }, [revision])

  /**
   * Read a local BPMN file as a new template draft.
   * @param event - a file selected by the user.
   */
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined || locked || !canSave) return
    setError(false)
    setImporting(true)
    try {
      if (file.size > MAX_BPMN_IMPORT_BYTES) { setError(true); return }
      create(file.name.replace(/\.(?:bpmn|xml)$/iu, '').slice(0, 200), await file.text())
    } catch (_error) {
      setError(true)
    } finally {
      setImporting(false)
    }
  }

  /** Open a reusable process with editable milestones and approval points. */
  const insertExample = useCallback(() => {
    create(t('workflow.softwareExample'), createWorkflowXml([
      t('workflow.example.prd'), t('workflow.example.design'), t('workflow.example.technical'),
      t('workflow.example.delivery'), t('workflow.example.qa'),
    ]))
  }, [create, t])

  /**
   * Validate BPMN and compare-and-set this exact template against the captured revision.
   * @param template - new or edited named process version.
   * @returns the save error, if a draft should remain open.
   */
  const save = useCallback(async (template: TeamWorkflowTemplate): Promise<string | null> => {
    if (edit === null || !writable || validate === undefined || revision !== edit.revision) return t('settings.conflict')
    const failure = await validate(template)
    if (failure !== null) return failure
    const next = templates.some(item => item.id === template.id)
      ? templates.map(item => item.id === template.id ? template : item) : [...templates, template]
    return await persist(edit.revision, { ...settings, templates: next }) ? null : t('workflow.saveFailed')
  }, [edit, writable, validate, revision, templates, persist, settings, t])
  const createEmpty = useCallback(() => { create('') }, [create])
  const chooseFile = useCallback(() => { input.current?.click() }, [])
  const close = useCallback(() => { setEdit(null) }, [])

  return <div className={css.settings}>
    {canSave && <div className={css.actions}>
      <Button size="sm" variant="outline" icon={<IconPlusOutlineRegular />} disabled={locked}
        onClick={createEmpty}>{t('workflow.add')}</Button>
      <input type="file" accept=".bpmn,.xml" ref={input} hidden onChange={(event) => { void importFile(event) }} />
      <Button size="sm" variant="outline" icon={<IconArchiveOutlineRegular />} disabled={locked}
        onClick={chooseFile}>{t('workflow.import')}</Button>
      <Button size="sm" variant="outline" disabled={locked} onClick={insertExample}>{t('workflow.softwareExample')}</Button>
      {browseExamples !== undefined && <Button size="sm" variant="outline" icon={<IconPlusOutlineRegular />}
        disabled={locked} onClick={browseExamples}>{t('examples.openLibrary')}</Button>}
    </div>}
    {error && <p className={css.error} role="alert">{t('workflow.importFailed')}</p>}
    {templates.length === 0 ? <p className={css.meta}>{t('workflow.empty')}</p> : <ul className={css.agentGrid}>
      {templates.map(template => <TemplateCard key={template.id} template={template} revision={revision}
        canSave={canSave} referenced={references.has(`${template.id}:${template.version}`)} open={setEdit} copy={create} t={t} />)}
    </ul>}
    {edit !== null && <BpmnEditor key={`${edit.template.id}:${edit.template.version}`} template={edit.template}
      departments={settings.departments ?? []} {...edit.readOnly || !canSave ? {} : { save }}
      stale={!edit.readOnly && edit.revision !== revision} close={close} t={t} />}
  </div>
}
