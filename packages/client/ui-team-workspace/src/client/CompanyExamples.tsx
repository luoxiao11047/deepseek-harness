/** Editable company examples adopted through one revision-checked profile update. */
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type MouseEvent } from 'react'
import type { ModelProviderGroup, ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelCatalogState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { Button, Checkbox, IconEditOutlineRegular, IconPlusOutlineRegular, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamDepartmentConfig, TeamDepartmentId, TeamProfileSettings, TeamWorkflowTemplate } from '@deepseek-ai/dsh-team-workspace/types'
import { BpmnEditor } from './BpmnEditor.tsx'
import { buildCompanyExample, createCompanyExampleWorkflow, getCompanyExamples, type CompanyExampleDraft } from './company-examples.ts'
import type { NS } from './locales.ts'
import type { TeamSettingsProps } from './TeamSettings.tsx'
import type { ValidateWorkflowTemplate } from './TeamWorkflows.tsx'
import css from './TeamWorkspace.module.css'

type Department = CompanyExampleDraft['departments'][number]
type Employee = Department['employees'][number]
type Workflow = CompanyExampleDraft['workflows'][number]
type WorkNode = Workflow['nodes'][number]
type BuildResult = ReturnType<typeof buildCompanyExample>
type Edit = { draft: CompanyExampleDraft; revision: number }
type Diagram = { template: TeamWorkflowTemplate; departments: TeamDepartmentConfig[] }
type Attempted = { departments: string[]; members: string[]; templates: string[] }
type Failure = 'validation' | 'save' | null
type ChoiceKind = 'department' | 'employee' | 'workflow' | 'review'
type ChangeChoice = (kind: ChoiceKind, key: string, parent: string, value: boolean) => void
const NO_GROUPS: readonly ModelProviderGroup[] = []

const DraftChoice = ({ kind, itemKey, parent = '', label, checked, change }: {
  kind: ChoiceKind
  itemKey: string
  parent?: string
  label: string
  checked: boolean
  change: ChangeChoice
}) => {
  const onChange = useCallback((value: boolean) => { change(kind, itemKey, parent, value) }, [change, kind, itemKey, parent])
  return <Checkbox label={label} checked={checked} onChange={onChange} />
}

/**
 * Check an example's model route against the currently loaded directory.
 * @param groups - configured providers and models.
 * @param selection - explicit choice for a new employee.
 * @returns whether the route is available.
 */
const availableModel = (groups: readonly ModelProviderGroup[], selection: ModelSelection | null): boolean =>
  selection !== null && groups.some(group => group.id === selection.provider && group.models.some(model => model.id === selection.model))

/**
 * Recognize an attempted adoption from its saved object identities, including renamed objects.
 * @param settings - latest accepted company settings.
 * @param attempted - identities sent in the most recent save attempt.
 * @returns whether every appended object is present in the accepted settings.
 */
const attemptPresent = (settings: TeamProfileSettings, attempted: Attempted | null): boolean => {
  if (attempted === null) return false
  const departments = new Set<string>((settings.departments ?? []).map(item => item.id))
  const members = new Set<string>(settings.members.map(item => item.id))
  const templates = new Set((settings.templates ?? []).map(item => item.id))
  return attempted.departments.every(id => departments.has(id))
    && attempted.members.every(id => members.has(id))
    && attempted.templates.every(id => templates.has(id))
}

/**
 * Configure a company example without changing saved settings until adoption succeeds.
 * @param props - current settings, model directory, validation and revision-checked persistence.
 * @returns the example library, editable draft and explicit adoption preview.
 */
export const CompanyExamples = ({
  settings, revision, writable, catalog, validate, persist, renderFactorySlot, busyChanged, t,
}: PropsLocale<typeof NS> & {
  settings: TeamProfileSettings
  revision: number
  writable: boolean
  catalog: ModelCatalogState
  validate?: ValidateWorkflowTemplate | undefined
  persist: (revision: number, settings: TeamProfileSettings) => Promise<boolean>
  renderFactorySlot: TeamSettingsProps['renderFactorySlot']
  /** Reports the event-owned validation/save lifetime, including failure cleanup. */
  busyChanged: (busy: boolean) => void
}) => {
  const headingId = useId()
  const [edit, setEdit] = useState<Edit | null>(null)
  const [prepared, setPrepared] = useState<BuildResult | null>(null)
  const [bulkModel, setBulkModel] = useState<ModelSelection | null>(null)
  const [diagram, setDiagram] = useState<Diagram | null>(null)
  const [modelsOpen, setModelsOpen] = useState(false)
  const [attempted, setAttempted] = useState<Attempted | null>(null)
  const [failure, setFailure] = useState<Failure>(null)
  const [validationMessage, setValidationMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const lock = useRef(false)
  const active = useRef(false)
  const current = useRef({ settings, revision, writable, catalog, validate })
  const groups = catalog.value?.groups ?? NO_GROUPS
  const catalogReady = catalog.status === 'ready' && groups.some(group => group.models.length > 0)
  const confirmed = attemptPresent(settings, attempted)
  const stale = edit !== null && edit.revision !== revision && !confirmed
  const locked = busy || !writable || confirmed
  const selectedDepartments = edit?.draft.departments.filter(department => department.selected) ?? []
  const selectedEmployees = selectedDepartments.flatMap(department => department.employees.filter(employee => employee.selected))
  const selectedWorkflows = edit?.draft.workflows.filter(workflow => workflow.selected) ?? []
  const missingModels = selectedEmployees.filter(employee => !availableModel(groups, employee.model))
  const empty = selectedDepartments.length === 0 && selectedWorkflows.length === 0
  const examples = edit === null ? getCompanyExamples(t) : []

  useEffect(() => {
    current.current = { settings, revision, writable, catalog, validate }
  }, [settings, revision, writable, catalog, validate])

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  /**
   * Open an independent draft with the current configuration revision.
   * @param event - button identifying the example selected from the library.
   */
  const configure = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    if (lock.current) return
    const draft = getCompanyExamples(t).find(example => example.id === event.currentTarget.dataset.example)
    if (draft === undefined) return
    setEdit({ draft, revision })
    setPrepared(null)
    setBulkModel(null)
    setFailure(null)
    setValidationMessage(null)
    setSaved(false)
    setAttempted(null)
  }, [revision, t])

  /** Return to the library without storing a draft. */
  const cancel = useCallback(() => {
    if (lock.current) return
    setEdit(null)
    setPrepared(null)
    setDiagram(null)
    setFailure(null)
    setValidationMessage(null)
  }, [])

  /**
   * Replace one department while retaining all other draft objects.
   * @param key - department identity within the example.
   * @param fields - changed department fields.
   */
  const changeDepartment = useCallback((key: string, fields: Partial<Department>) => {
    if (lock.current) return
    setEdit(value => value === null ? null : { ...value, draft: { ...value.draft,
      departments: value.draft.departments.map(department => department.key === key ? { ...department, ...fields } : department),
    } })
  }, [])

  /**
   * Change one employee's fields, preserving their explicit model override.
   * @param departmentKey - owning draft department.
   * @param employeeKey - employee identity within that department.
   * @param fields - changed employee fields.
   */
  const changeEmployee = useCallback((departmentKey: string, employeeKey: string, fields: Partial<Employee>) => {
    if (edit === null || lock.current) return
    const department = edit.draft.departments.find(value => value.key === departmentKey)
    if (department !== undefined) changeDepartment(departmentKey, {
      employees: department.employees.map(employee => employee.key === employeeKey ? { ...employee, ...fields } : employee),
    })
  }, [edit, changeDepartment])

  /**
   * Replace fields on one workflow in the example.
   * @param key - workflow identity within the example.
   * @param fields - changed workflow fields.
   */
  const changeWorkflow = useCallback((key: string, fields: Partial<Workflow>) => {
    if (lock.current) return
    setEdit(value => value === null ? null : { ...value, draft: { ...value.draft,
      workflows: value.draft.workflows.map(workflow => workflow.key === key ? { ...workflow, ...fields } : workflow),
    } })
  }, [])

  /**
   * Edit one work stage's duties, expected output or confirmation requirement.
   * @param workflow - workflow containing the stage.
   * @param key - stage identity.
   * @param fields - changed stage fields.
   */
  const changeNode = useCallback((workflow: Workflow, key: string, fields: Partial<WorkNode>) => {
    changeWorkflow(workflow.key, { nodes: workflow.nodes.map(node => node.key === key ? { ...node, ...fields } : node) })
  }, [changeWorkflow])

  /**
   * Apply a checkbox edit to its identified draft item.
   * @param kind - selection or review field being changed.
   * @param key - target item identity.
   * @param parent - owning department or workflow identity.
   * @param value - requested checkbox state.
   */
  const changeChoice = useCallback<ChangeChoice>((kind, key, parent, value) => {
    if (kind === 'department') { changeDepartment(key, { selected: value }); return }
    if (kind === 'employee') { changeEmployee(parent, key, { selected: value }); return }
    if (kind === 'workflow') { changeWorkflow(key, { selected: value }); return }
    const workflow = edit?.draft.workflows.find(item => item.key === parent)
    if (workflow !== undefined) changeNode(workflow, key, { reviewRequired: value })
  }, [changeDepartment, changeEmployee, changeWorkflow, changeNode, edit])

  /**
   * Update the name or role identified by a text input's draft keys.
   * @param event - changed input and its draft identifiers.
   */
  const changeName = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const { department, employee, workflow: workflowKey, node, field } = event.currentTarget.dataset
    const name = event.currentTarget.value
    if (department !== undefined) {
      if (employee === undefined) changeDepartment(department, { name })
      else changeEmployee(department, employee, field === 'role' ? { role: name } : { name })
    } else if (workflowKey !== undefined) {
      if (node === undefined) changeWorkflow(workflowKey, { name })
      else {
        const workflow = edit?.draft.workflows.find(item => item.key === workflowKey)
        if (workflow !== undefined) changeNode(workflow, node, { name })
      }
    }
  }, [changeDepartment, changeEmployee, changeWorkflow, changeNode, edit])

  /** Apply the chosen model only to selected employees in selected new departments. */
  const applyModel = useCallback(() => {
    if (lock.current || !writable || !availableModel(groups, bulkModel)) return
    setEdit(value => value === null ? null : { ...value, draft: { ...value.draft,
      departments: value.draft.departments.map(department => !department.selected ? department : { ...department,
        employees: department.employees.map(employee => !employee.selected ? employee : { ...employee, model: bulkModel }),
      }),
    } })
  }, [writable, groups, bulkModel])

  /** Build an adoption proposal without validating remotely or storing settings. */
  const preview = useCallback(() => {
    if (edit === null || lock.current || confirmed) return
    setPrepared(buildCompanyExample(edit.draft, settings, groups))
    setEdit({ ...edit, revision })
    setFailure(null)
    setValidationMessage(null)
  }, [edit, settings, groups, revision, confirmed])

  /** Return from the adoption preview to the unchanged editable draft. */
  const backToDraft = useCallback(() => {
    if (lock.current) return
    setPrepared(null)
    setFailure(null)
    setValidationMessage(null)
  }, [])

  /**
   * Open a read-only process diagram without needing valid employee model choices.
   * @param event - button identifying the process to display.
   */
  const viewDiagram = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    if (edit === null || lock.current) return
    const workflow = edit.draft.workflows.find(item => item.key === event.currentTarget.dataset.workflow)
    if (workflow === undefined) return
    const departments = edit.draft.departments.map(department => ({
      id: department.key as TeamDepartmentId, name: department.name, responsibilities: department.responsibilities,
    }))
    setDiagram({ departments, template: { id: workflow.key, version: 1, name: workflow.name,
      xml: createCompanyExampleWorkflow(workflow, new Map(departments.map(department => [department.id, department.id]))),
    } })
  }, [edit])

  /** Close the read-only workflow diagram. */
  const closeDiagram = useCallback(() => { setDiagram(null) }, [])

  /** Open the existing model settings without changing the example draft. */
  const openModels = useCallback(() => {
    if (!lock.current) setModelsOpen(true)
  }, [])

  /** Close model settings while retaining the current example and model choices. */
  const closeModels = useCallback(() => { setModelsOpen(false) }, [])

  /**
   * Validate every proposed workflow, then persist the exact proposal once.
   * Revision or model changes during validation retain the draft and prevent persistence.
   */
  const save = useCallback(async () => {
    if (edit === null || prepared?.ok !== true || lock.current || !writable || stale || !catalogReady
      || validate === undefined || confirmed) return
    lock.current = true
    setBusy(true)
    busyChanged(true)
    setFailure(null)
    setValidationMessage(null)
    let phase: Exclude<Failure, null> = 'validation'
    try {
      const proposal = prepared
      for (const template of proposal.added.templates) {
        const message = await validate(template)
        if (!active.current) return
        if (message !== null) { setFailure('validation'); setValidationMessage(message); return }
      }
      const latest = current.current
      if (!active.current || latest.revision !== edit.revision || !latest.writable) return
      const latestGroups = latest.catalog.value?.groups ?? NO_GROUPS
      if (latest.catalog.status !== 'ready' || latest.validate !== validate) { setFailure('validation'); return }
      const rechecked = buildCompanyExample(edit.draft, latest.settings, latestGroups)
      if (!rechecked.ok) { setPrepared(rechecked); return }
      phase = 'save'
      setAttempted({
        departments: proposal.added.departments.map(item => item.id),
        members: proposal.added.members.map(item => item.id),
        templates: proposal.added.templates.map(item => item.id),
      })
      const accepted = await persist(edit.revision, proposal.settings)
      if (accepted) { setEdit(null); setPrepared(null); setSaved(true) }
      else setFailure('save')
    } catch (_error) {
      if (active.current) setFailure(phase)
    } finally {
      lock.current = false
      if (active.current) setBusy(false)
      busyChanged(false)
    }
  }, [edit, prepared, writable, stale, catalogReady, validate, persist, busyChanged, confirmed])

  /** Submit the explicit adoption action from the preview. */
  const saveDraft = useCallback(() => { void save() }, [save])

  return <div className={css.settings} aria-busy={busy}>
    <p className={css.meta}>{t('examples.notice')}</p>
    {(saved || confirmed) && <p className={css.meta} role="status">{t('examples.saved')}</p>}
    {edit !== null && attempted !== null && !busy && !saved && !confirmed
      && <p className={css.error} role="alert">{t('examples.saveFailed')}</p>}
    {edit === null ? <>
      <h2 className={css.exampleTitle}>{t('examples.title')}</h2>
      {(['industry', 'function'] as const).map(category => <section key={category} className={css.exampleSection}>
        <h3>{t(category === 'industry' ? 'examples.industry' : 'examples.function')}</h3>
        <ul className={css.agentGrid}>{examples.filter(example => example.category === category).map(example =>
          <li key={example.id} className={css.exampleItem}><article className={css.agentCard} aria-labelledby={`${headingId}-${example.id}`}>
            <div className={css.agentHeading}><h2 id={`${headingId}-${example.id}`}>{example.title}</h2></div>
            <p className={css.prose}>{example.summary}</p>
            <div className={css.actions}><Button size="sm" variant="outline" icon={<IconEditOutlineRegular />}
              data-example={example.id} onClick={configure}>{t('examples.configure')}</Button></div>
          </article></li>)}</ul>
      </section>)}
    </> : <>
      <div className={css.exampleHeading}>
        <h2 className={css.exampleTitle}>{edit.draft.title}</h2>
        <Button size="sm" variant="outline" disabled={busy} onClick={cancel}>{t('examples.cancel')}</Button>
      </div>
      {stale && <p className={css.error} role="alert">{t('examples.stale')}</p>}
      {!writable && <p className={css.meta} role="status">{t('settings.readOnly')}</p>}
      {failure === 'validation' && !confirmed && <p className={css.error} role="alert">
        {t('examples.validationFailed', { message: validationMessage ?? '' })}
      </p>}
      {prepared === null ? <>
        <dl className={css.exampleContext}>
          <div><dt>{t('examples.background')}</dt><dd>{edit.draft.summary}</dd></div>
          <div><dt>{t('examples.input')}</dt><dd>{edit.draft.input}</dd></div>
          <div><dt>{t('examples.resources')}</dt><dd>{edit.draft.resources}</dd></div>
        </dl>
        <fieldset className={css.exampleBulkField} disabled={locked}>
          <legend>{t('examples.bulkModel')}</legend>
          <div className={css.exampleBulk}>
            {renderFactorySlot('model.selection.catalog-picker', {
              selection: bulkModel, disabled: locked, onSelect: setBulkModel,
            })}
            <Button variant="outline" size="sm" disabled={locked || !catalogReady || !availableModel(groups, bulkModel) || selectedEmployees.length === 0}
              onClick={applyModel}>{t('examples.applyModel')}</Button>
          </div>
          <p className={css.meta}>{t('examples.modelRequired')}</p>
          {!catalogReady && <>
            <p className={css.meta} role="status">{t('member.configureModel')}</p>
            <div className={css.actions}><Button variant="outline" size="sm" onClick={openModels}>
              {t('examples.configureModels')}</Button></div>
          </>}
        </fieldset>
        <section className={css.exampleSection} aria-label={t('settings.departmentsTab')}>
          <h3>{t('settings.departmentsTab')}</h3>
          {edit.draft.departments.map(department => <fieldset key={department.key} className={css.exampleGroup} disabled={locked}>
            <legend>{department.name}</legend>
            <DraftChoice kind="department" itemKey={department.key} label={t('examples.selectDepartment')}
              checked={department.selected} change={changeChoice} />
            <div className={css.basicGrid}>
              <label className={css.field}>{t('departments.name')}<Input value={department.name} maxLength={200}
                data-department={department.key} onChange={changeName} /></label>
              <label className={css.field}>{t('examples.leader')}
                <select value={department.leaderKey}
                  onChange={(event) => { changeDepartment(department.key, { leaderKey: event.currentTarget.value }) }}>
                  <option value="">{t('departments.noLeader')}</option>
                  {department.employees.filter(employee => employee.selected).map(employee =>
                    <option key={employee.key} value={employee.key}>{employee.name}</option>)}
                </select>
              </label>
            </div>
            <label className={css.field}>{t('departments.responsibilities')}<textarea className={css.textarea} rows={3}
              value={department.responsibilities}
              onChange={(event) => { changeDepartment(department.key, { responsibilities: event.currentTarget.value }) }} /></label>
            {department.employees.map(employee => <details key={employee.key} className={css.exampleEmployee}>
              <summary>{employee.name}<span className={css.meta}>{employee.role}</span></summary>
              <div className={css.exampleFields}>
                <DraftChoice kind="employee" itemKey={employee.key} parent={department.key} label={t('examples.selectEmployee')}
                  checked={employee.selected} change={changeChoice} />
                <div className={css.basicGrid}>
                  <label className={css.field}>{t('member.name')}<Input value={employee.name} maxLength={200}
                    data-department={department.key} data-employee={employee.key} onChange={changeName} /></label>
                  <label className={css.field}>{t('member.role')}<Input value={employee.role} maxLength={200}
                    data-department={department.key} data-employee={employee.key} data-field="role" onChange={changeName} /></label>
                </div>
                <label className={css.field}>{t('member.description')}
                  <textarea className={css.textarea} rows={2} value={employee.description}
                    onChange={(event) => { changeEmployee(department.key, employee.key, { description: event.currentTarget.value }) }} />
                </label>
                <label className={css.field}>{t('member.instructions')}<textarea className={css.textarea} rows={6} value={employee.instructions}
                  onChange={(event) => { changeEmployee(department.key, employee.key, { instructions: event.currentTarget.value }) }} />
                </label>
                <div className={css.field}><span>{t('member.model')}</span>
                  {renderFactorySlot('model.selection.catalog-picker', { selection: employee.model, disabled: locked,
                    onSelect: (model) => { changeEmployee(department.key, employee.key, { model }) },
                  })}
                  {department.selected && employee.selected && !availableModel(groups, employee.model)
                    && <p className={css.meta}>{t('member.chooseModel')}</p>}
                </div>
              </div>
            </details>)}
          </fieldset>)}
        </section>
        <section className={css.exampleSection} aria-label={t('workflow.title')}>
          <h3>{t('workflow.title')}</h3>
          {edit.draft.workflows.map((workflow, index) => <section key={workflow.key} className={css.exampleGroup}>
            <fieldset className={css.exampleWorkflowFields} disabled={locked}>
              <legend>{t(index === 0 ? 'examples.quick' : 'examples.complete')}</legend>
              <DraftChoice kind="workflow" itemKey={workflow.key} label={workflow.name}
                checked={workflow.selected} change={changeChoice} />
              <label className={css.field}>{t('workflow.name')}<Input value={workflow.name} maxLength={200}
                data-workflow={workflow.key} onChange={changeName} /></label>
              <ol className={css.exampleStages}>{workflow.nodes.map(node => <li key={node.key}>
                <details className={css.exampleEmployee}>
                  <summary>{node.name}</summary>
                  <div className={css.exampleFields}>
                    <label className={css.field}>{t('workflow.nodeName')}<Input value={node.name} maxLength={200}
                      data-workflow={workflow.key} data-node={node.key} onChange={changeName} /></label>
                    <label className={css.field}>{t('member.department')}<select value={node.departmentKey}
                      onChange={(event) => { changeNode(workflow, node.key, { departmentKey: event.currentTarget.value }) }}>
                      {edit.draft.departments.map(department =>
                        <option key={department.key} value={department.key}>{department.name}</option>)}
                    </select></label>
                    <label className={css.field}>{t('departments.responsibilities')}<textarea className={css.textarea} rows={3}
                      value={node.responsibilities}
                      onChange={(event) => { changeNode(workflow, node.key, { responsibilities: event.currentTarget.value }) }} /></label>
                    <label className={css.field}>{t('workflow.deliverables')}<textarea className={css.textarea} rows={3}
                      value={node.deliverables.join('\n')}
                      onChange={(event) => { changeNode(workflow, node.key, { deliverables: event.currentTarget.value.split('\n') }) }} />
                    </label>
                    <label className={css.field}>{t('workflow.completion')}<textarea className={css.textarea} rows={3}
                      value={node.completionCriteria}
                      onChange={(event) => { changeNode(workflow, node.key, { completionCriteria: event.currentTarget.value }) }} /></label>
                    <DraftChoice kind="review" itemKey={node.key} parent={workflow.key} label={t('workflow.reviewRequired')}
                      checked={node.reviewRequired} change={changeChoice} />
                  </div>
                </details>
              </li>)}</ol>
            </fieldset>
            <div className={css.actions}><Button variant="outline" size="sm" disabled={busy}
              data-workflow={workflow.key} onClick={viewDiagram}>{t('examples.workflowDiagram')}</Button></div>
          </section>)}
        </section>
        <div className={css.actions}><Button icon={<IconPlusOutlineRegular />} disabled={busy || confirmed}
          onClick={preview}>{t('examples.preview')}</Button></div>
      </> : <section className={css.exampleSection} aria-label={t('examples.previewTitle')}>
        <h3>{t('examples.previewTitle')}</h3>
        {empty && <p className={css.error} role="alert">{t('examples.emptySelection')}</p>}
        {!prepared.ok && <ul className={css.exampleProblems} role="alert">{prepared.problems.map((problem, index) =>
          <li key={index}>{t(`examples.problem.${problem.code}`, { name: problem.name ?? '' })}</li>)}</ul>}
        {!catalogReady && <>
          <p className={css.error} role="alert">{t('member.configureModel')}</p>
          <div className={css.actions}><Button variant="outline" size="sm" disabled={busy} onClick={openModels}>
            {t('examples.configureModels')}</Button></div>
        </>}
        {missingModels.length > 0 && <p className={css.error} role="alert">{t('examples.modelRequired')}</p>}
        {validate === undefined && <p className={css.error} role="alert">{t('examples.validationUnavailable')}</p>}
        <div className={css.examplePreview}>
          <section className={css.exampleSection}><h3>{t('examples.newDepartment')}</h3>
            <ul className={css.exampleList}>{selectedDepartments.map(department => <li key={department.key}>{department.name}</li>)}</ul>
          </section>
          <section className={css.exampleSection}><h3>{t('examples.newEmployee')}</h3>
            <ul className={css.exampleList}>{selectedEmployees.map(employee => <li key={employee.key}>
              <span>{employee.name}</span><span className={css.meta}>{employee.role}</span>
              <span className={css.meta}>{employee.model === null ? t('member.chooseModel') : `${employee.model.provider} / ${employee.model.model}`}</span>
            </li>)}</ul>
          </section>
          <section className={css.exampleSection}><h3>{t('examples.newWorkflow')}</h3>
            <ul className={css.exampleList}>{selectedWorkflows.map(workflow => <li key={workflow.key}>{workflow.name}</li>)}</ul>
          </section>
        </div>
        <div className={css.actions}>
          <Button variant="outline" disabled={busy} onClick={backToDraft}>{t('examples.back')}</Button>
          <Button icon={<IconPlusOutlineRegular />}
            disabled={locked || stale || !prepared.ok || empty || !catalogReady || missingModels.length > 0 || validate === undefined}
            onClick={saveDraft}>{t(busy ? 'examples.saving' : 'examples.save')}</Button>
        </div>
      </section>}
    </>}
    {diagram !== null && <BpmnEditor template={diagram.template} departments={diagram.departments} close={closeDiagram} t={t} />}
    {modelsOpen && <Modal open onClose={closeModels} title={t('examples.configureModels')} closeLabel={t('close')}
      className={css.exampleModelsDialog ?? ''}>
      {renderFactorySlot('settings.section.view', { id: 'models', close: closeModels })}
    </Modal>}
  </div>
}
