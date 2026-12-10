/** User-confirmed recovery of earlier workflow assignments and member models. */
import { useCallback, useRef, useState, type MouseEvent } from 'react'
import { Button, IconWarningOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionProjectionMap } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ModelCatalogState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PropsLocale, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RetireTeamWorkflowTask, TeamWorkspaceView } from '@deepseek-ai/dsh-team-workspace/types'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

/** Actual current selection and observed activity of one started member. */
export interface RecoveryMember {
  sessionId: SessionId
  name: string
  model: ModelSelection | undefined
  running: boolean | undefined
}

/** Preserve stable Remote failure codes, including unconfirmed persistence. */
export type RecoveryResult = { ok: true; value?: void } | { ok: false; error: { code?: string; name?: string; message: string } }

/** Unknown-write state retained by the source Session binding across view remounts. */
export interface RecoveryState {
  unconfirmed: boolean
  busy?: boolean
  message?: string
}

/** Source-bound user actions; none starts or resumes an Agent. */
export interface RecoveryCommands {
  /**
   * Retire the confirmed old assignment without completing it or resuming work.
   * @param request - Exact workspace, workflow, attempt and task revisions shown to the user.
   * @returns a saved outcome or structured failure; unconfirmed persistence blocks dependent writes.
   */
  retireWorkflowTask?: (request: RetireTeamWorkflowTask) => Promise<RecoveryResult>
  /**
   * Change one explicitly selected member's next-request model.
   * @param sessionId - Started member Session in the bound root workspace.
   * @param selection - Provider, model, supported reasoning and that member's current context budget.
   * @returns the individual selection outcome without testing model availability or starting work.
   */
  selectMemberModel?: (sessionId: SessionId, selection: ModelSelection) => Promise<RecoveryResult>
  /**
   * Refresh the current source projections before clearing an unknown-write lock.
   * @returns whether the source projections could be verified; never retries a prior mutation.
   */
  recheckRecovery?: () => Promise<RecoveryResult>
}

/** Data and access-filtered commands for a returned workflow's recovery dialog. */
export interface WorkflowRecoveryProps extends PropsLocale<typeof NS>, Pick<PropsRenderFactories, 'renderFactorySlot'>, RecoveryCommands {
  team: TeamWorkspaceView
  board: SessionProjectionMap['agentTeam'] | undefined
  members: readonly RecoveryMember[]
  managerModel: ModelSelection | undefined
  catalog: ModelCatalogState
  recoveryState?: RecoveryState
}

type Task = NonNullable<WorkflowRecoveryProps['board']>['tasks'][number]
type Assignment = NonNullable<TeamWorkspaceView['workflowAssignments']>[number]
type Confirmation = { request: RetireTeamWorkflowTask; task: Task; assignment: Assignment }

/**
 * Join the current workflow's accepted assignments to known unfinished tasks.
 * @param team - Workspace projection with current-workflow assignment associations.
 * @param board - Active task projection; absent rows, including deleted tasks, do not block locally.
 * @returns known unfinished assignments across attempts; the server still checks all settlement conditions.
 */
export const unfinishedWorkflowTasks = (team: TeamWorkspaceView, board: WorkflowRecoveryProps['board']): {
  assignment: Assignment
  task: Task
}[] => {
  const tasks = new Map(board?.tasks.map(task => [task.id, task]))
  return (team.workflowAssignments ?? []).flatMap((assignment) => {
    const task = tasks.get(assignment.taskId)
    return task === undefined || task.status === 'completed' || task.status === 'deleted' ? [] : [{ assignment, task }]
  })
}

/**
 * Retain the member's own capacity and only catalog-supported reasoning.
 * @param current - Actual member Session selection.
 * @param choice - Explicit provider/model choice.
 * @param catalog - Current advisory model catalog.
 * @returns the next selection, or undefined when the model is unavailable.
 */
const memberSelection = (current: ModelSelection, choice: ModelSelection, catalog: ModelCatalogState): ModelSelection | undefined => {
  const model = catalog.value?.groups.find(group => group.id === choice.provider)?.models.find(model => model.id === choice.model)
  if (model === undefined) return undefined
  const effort = model.reasoning?.efforts.some(effort => effort.id === choice.reasoningEffort) === true ? choice.reasoningEffort : undefined
  return { provider: choice.provider, model: choice.model,
    ...effort === undefined ? {} : { reasoningEffort: effort },
    ...current.contextBudget === undefined ? {} : { contextBudget: { ...current.contextBudget } },
  }
}

/**
 * Display one member's current model, explicit selection and individual outcome.
 * @param props - Member Session data and the dialog's serialized model action.
 * @returns the member selection controls.
 */
const MemberModel = ({ member, selected, toggle, disabled, change, result, renderFactorySlot, t }: PropsLocale<typeof NS>
  & Pick<PropsRenderFactories, 'renderFactorySlot'> & {
    member: RecoveryMember
    selected: boolean
    toggle: (sessionId: SessionId) => void
    disabled: boolean
    change: (members: readonly RecoveryMember[], choice: ModelSelection) => Promise<void>
    result: RecoveryResult | undefined
  }) => {
  const [draft, setDraft] = useState<ModelSelection | null>(null)
  const toggleSelected = useCallback(() => { toggle(member.sessionId) }, [member.sessionId, toggle])
  const save = useCallback(() => { if (draft !== null) void change([member], draft) }, [change, draft, member])
  return <li className={css.member} aria-label={member.name}>
    <div className={css.actions}>
      <label className={css.actions}>
        <input type="checkbox" checked={selected} disabled={disabled || member.model === undefined}
          aria-label={t('workflowRecovery.selectMember', { name: member.name })} onChange={toggleSelected} />
        <span>{member.name}</span>
      </label>
      <span className={css.meta}>{member.model === undefined ? t('workflowRecovery.modelUnknown') : `${member.model.provider}/${member.model.model}`}</span>
    </div>
    {member.model !== undefined && <div className={css.actions}>
      {renderFactorySlot('model.selection.catalog-picker', { selection: draft ?? member.model, disabled, onSelect: setDraft })}
      <Button size="sm" variant="outline" disabled={disabled || draft === null} onClick={save}>{t('workflowRecovery.saveModel')}</Button>
    </div>}
    {result !== undefined && <p className={result.ok ? css.meta : css.error} role={result.ok ? 'status' : 'alert'}>
      {result.ok ? t('workflowRecovery.modelSaved') : result.error.message}
    </p>}
  </li>
}

/**
 * Inspect old assignments and explicitly select recovery actions.
 * @param props - Current projections, observed member Sessions and authorized commands.
 * @returns the workflow recovery entry and dialog.
 */
export const WorkflowRecovery = ({
  team, board, members, managerModel, catalog, retireWorkflowTask, selectMemberModel, recheckRecovery,
  recoveryState, renderFactorySlot, t,
}: WorkflowRecoveryProps) => {
  const [open, setOpen] = useState(false)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [localUnconfirmed, setUnconfirmed] = useState(false)
  const [localBusy, setBusy] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<SessionId>>(new Set())
  const [modelResults, setModelResults] = useState<ReadonlyMap<SessionId, RecoveryResult>>(new Map())
  const [retired, setRetired] = useState<ReadonlySet<Task['id']>>(new Set())
  const lock = useRef(false)
  const workflow = team.workflow
  const unconfirmed = recoveryState?.unconfirmed ?? localUnconfirmed
  const busy = localBusy || recoveryState?.busy === true
  const tasks = new Map(board?.tasks.map(task => [task.id, task]))
  const dependentsByTask = new Map<Task['id'], Task[]>()
  for (const task of board?.tasks ?? []) {
    if (task.status === 'deleted') continue
    for (const id of task.blockedBy) {
      const dependents = dependentsByTask.get(id)
      if (dependents === undefined) dependentsByTask.set(id, [task])
      else dependents.push(task)
    }
  }
  const owners = new Map(members.map(member => [member.sessionId, member]))
  const unfinished = unfinishedWorkflowTasks(team, board)
  const incomplete = unfinished.filter(({ assignment }) => assignment.attempt < (workflow?.attempt ?? 0))
    .map(({ assignment }) => assignment)
  const readable = team.failure === undefined && board !== undefined && board.failure === undefined

  /**
   * Resolve why a currently displayed assignment cannot be retired.
   * @param assignment - Accepted old workflow assignment.
   * @param task - Current task board snapshot, absent after deletion.
   * @returns the localized reason key, or undefined when local checks pass.
   */
  const blockedReason = (assignment: Assignment, task: Task | undefined) => {
    if (!readable || task === undefined) return 'workflowRecovery.unavailable' as const
    if (retired.has(task.id)) return 'workflowRecovery.retired' as const
    if (task.ownerId !== assignment.sessionId) return 'workflowRecovery.ownerChanged' as const
    if (owners.get(assignment.sessionId)?.running !== false) return 'workflowRecovery.active' as const
    if (dependentsByTask.has(task.id)) return 'workflowRecovery.dependent' as const
    return undefined
  }

  const close = useCallback(() => { if (!lock.current) { setOpen(false); setConfirmation(null) } }, [])
  const show = useCallback(() => { setOpen(true) }, [])
  const cancelConfirmation = useCallback(() => { if (!lock.current) setConfirmation(null) }, [])
  const toggle = useCallback((id: SessionId) => { setSelected((previous) => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }) }, [])

  /**
   * Keep unknown writes visible and stop every dependent action until rechecked.
   * @param message - Failure report retained even when the task disappears.
   */
  const markUnconfirmed = useCallback((message: string) => {
    setError(message)
    setUnconfirmed(true)
  }, [])

  /** Re-read saved projections without repeating the retirement request. */
  const recheck = useCallback(async () => {
    if (lock.current || recheckRecovery === undefined) return
    lock.current = true
    setBusy(true)
    try {
      const result = await recheckRecovery()
      if (result.ok) { setUnconfirmed(false); setError(null); setConfirmation(null) }
      else setError(result.error.message)
    } catch (_error) {
      setError(t('workflowRecovery.saveFailed'))
    } finally { lock.current = false; setBusy(false) }
  }, [recheckRecovery, t])
  const recheckSaved = useCallback(() => { void recheck() }, [recheck])

  /** Submit only the task revision and workflow identity explicitly confirmed. */
  const retire = useCallback(async () => {
    if (confirmation === null || retireWorkflowTask === undefined || lock.current || unconfirmed || workflow?.status !== 'returned') return
    const { request, assignment } = confirmation
    const task = tasks.get(request.taskId)
    if (request.expectedRevision !== team.revision || request.instanceId !== workflow.id || request.attempt !== workflow.attempt
      || task?.revision !== request.taskRevision || blockedReason(assignment, task) !== undefined) return
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await retireWorkflowTask(request)
      if (result.ok) {
        setRetired(previous => new Set([...previous, request.taskId]))
        setConfirmation(null)
      } else if (result.error.code === 'TEAM_TASK_PERSISTENCE_UNCONFIRMED') markUnconfirmed(result.error.message)
      else setError(result.error.message)
    } catch (_error) {
      markUnconfirmed(t('workflowRecovery.saveFailed'))
    } finally { lock.current = false; setBusy(false) }
  }, [confirmation, retireWorkflowTask, unconfirmed, workflow, tasks, team.revision, blockedReason, markUnconfirmed, t])
  const confirmRetirement = useCallback(() => { void retire() }, [retire])

  /**
   * Save each explicitly chosen member independently and retain partial failures.
   * @param targets - Members explicitly selected for this operation.
   * @param choice - Catalog model or the general manager's current selection.
   */
  const changeModels = useCallback(async (targets: readonly RecoveryMember[], choice: ModelSelection) => {
    if (selectMemberModel === undefined || lock.current || unconfirmed) return
    lock.current = true
    setBusy(true)
    try {
      for (const member of targets) {
        const selection = member.model === undefined ? undefined : memberSelection(member.model, choice, catalog)
        let result: RecoveryResult
        if (selection === undefined) result = { ok: false, error: { message: t('workflowRecovery.modelUnknown') } }
        else {
          try { result = await selectMemberModel(member.sessionId, selection) }
          catch (_error) { result = { ok: false, error: { message: t('workflowRecovery.saveFailed') } } }
        }
        setModelResults(previous => new Map([...previous, [member.sessionId, result]]))
        if (!result.ok && (result.error.code === 'TEAM_TASK_PERSISTENCE_UNCONFIRMED'
          || result.error.code === 'subagent/model-selection-unconfirmed')) {
          markUnconfirmed(result.error.message)
          break
        }
      }
    } finally { lock.current = false; setBusy(false) }
  }, [selectMemberModel, unconfirmed, catalog, markUnconfirmed, t])
  const applyManager = useCallback(() => {
    if (managerModel !== undefined) void changeModels(members.filter(member => selected.has(member.sessionId)), managerModel)
  }, [changeModels, managerModel, members, selected])
  /**
   * Capture the exact assignment and revisions before displaying its confirmation.
   * @param event - User gesture on an old assignment's retirement action.
   */
  const prepareRetirement = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    if (workflow?.status !== 'returned') return
    const assignment = incomplete.find(assignment => assignment.taskId === event.currentTarget.dataset.task)
    const task = assignment === undefined ? undefined : tasks.get(assignment.taskId)
    if (assignment === undefined || task === undefined) return
    setError(null)
    setConfirmation({ task, assignment, request: { expectedRevision: team.revision,
      instanceId: workflow.id, attempt: workflow.attempt, taskId: task.id, taskRevision: task.revision } })
  }, [incomplete, tasks, team.revision, workflow])

  if (workflow?.status !== 'returned' && !unconfirmed) return null
  const stale = confirmation !== null && (workflow?.id !== confirmation.request.instanceId
    || workflow.attempt !== confirmation.request.attempt
    || workflow.status !== 'returned' || team.revision !== confirmation.request.expectedRevision
    || tasks.get(confirmation.request.taskId)?.revision !== confirmation.request.taskRevision)
  const confirmBlocked = confirmation !== null
    && blockedReason(confirmation.assignment, tasks.get(confirmation.request.taskId)) !== undefined
  const visibleError = localUnconfirmed && recoveryState?.unconfirmed === false ? null : error
  const notice = visibleError === null && !unconfirmed ? null : <p className={css.error} role="alert">
    {unconfirmed ? `${t('workflowRecovery.unknown')} ${visibleError ?? recoveryState?.message ?? ''}` : visibleError}
  </p>
  return <section className={css.section}>
    {!open && unfinished.length > 0 && <div className={css.section} role="status">
      <p className={css.meta}>{t('workflowRecovery.resumeBlocked')}</p>
      <ul className={css.departmentMembers}>{unfinished.map(({ task }) => <li key={task.id}>
        {t('workflowRecovery.task', { id: task.id })} · {task.subject}
      </li>)}</ul>
    </div>}
    <Button size="sm" variant="outline" icon={<IconWarningOutlineRegular />} onClick={show}>{t('workflowRecovery.open')}</Button>
    {!open && notice}
    <Modal open={open} title={t(confirmation === null ? 'workflowRecovery.title' : 'workflowRecovery.confirmTitle')}
      className={css.recoveryDialog ?? ''} contentClassName={css.recoveryDialogContent ?? ''}
      closeLabel={t('close')} onClose={close} {...confirmation === null ? {} : { tone: 'warning' }}
      footer={<div className={css.recoveryDialogFooter}>
        {notice}
        <div className={css.actions}>
          {unconfirmed && <Button variant="outline" disabled={busy || recheckRecovery === undefined}
            onClick={recheckSaved}>{t('workflowRecovery.recheck')}</Button>}
          {confirmation === null ? <Button variant="outline" disabled={busy} onClick={close}>{t('close')}</Button> : <>
            <Button variant="outline" disabled={busy} data-modal-autofocus onClick={cancelConfirmation}>{t('cancel')}</Button>
            <Button variant="primary" disabled={busy || unconfirmed || stale || confirmBlocked}
              onClick={confirmRetirement}>{t('workflowRecovery.confirm')}</Button>
          </>}
        </div>
      </div>}>
      {confirmation !== null ? <div className={css.section}>
        <p className={css.prose}>{t('workflowRecovery.task', { id: confirmation.task.id })} · {confirmation.task.subject}</p>
        <p className={css.meta}>{t('workflowRecovery.taskRevision', { revision: confirmation.request.taskRevision })}</p>
        <p className={css.prose}>{confirmation.task.description}</p>
        <p>{owners.get(confirmation.assignment.sessionId)?.name ?? confirmation.assignment.sessionId}</p>
        <p className={css.meta}>{owners.get(confirmation.assignment.sessionId)?.model === undefined
          ? t('workflowRecovery.modelUnknown')
          : `${owners.get(confirmation.assignment.sessionId)?.model?.provider}/${owners.get(confirmation.assignment.sessionId)?.model?.model}`}</p>
        {confirmation.assignment.parentTaskId !== undefined && <p className={css.meta}>{t('workflow.parentTask', { task: confirmation.assignment.parentTaskId })}</p>}
        <p className={css.prose}>{t('workflowRecovery.effect')}</p>
        {(stale || confirmBlocked) && !unconfirmed && <p className={css.error} role="alert">{t('workflowRecovery.unavailable')}</p>}
      </div> : <div className={css.section}>
        <p className={css.prose}>{t('workflowRecovery.explain')}</p>
        {!readable && <p className={css.error} role="alert">{t('workflowRecovery.unavailable')}</p>}
        {readable && unfinished.length === 0 && !unconfirmed && <p className={css.meta}>{t('workflowRecovery.settled')}</p>}
        <ul className={css.roster}>
          {incomplete.map((assignment) => {
            const task = tasks.get(assignment.taskId)
            if (task === undefined) return null
            const member = owners.get(assignment.sessionId)
            const reason = blockedReason(assignment, task)
            const dependents = dependentsByTask.get(task.id) ?? []
            return <li className={css.member} key={task.id}>
              <details>
                <summary>{task.subject}</summary>
                <p className={css.prose}>{task.description}</p>
                <p className={css.meta}>{t('workflowRecovery.taskRevision', { revision: task.revision })}</p>
                {task.blockedBy.length > 0 && <p className={css.meta}>{t('workflowRecovery.prerequisites', { tasks: task.blockedBy.join(', ') })}</p>}
                {dependents.length > 0 && <p className={css.meta}>{t('workflowRecovery.dependents', { tasks: dependents.map(task => task.id).join(', ') })}</p>}
                {task.ownerId !== assignment.sessionId && <p className={css.meta}>
                  {t('workflowRecovery.currentOwner', { owner: task.ownerName ?? task.ownerId ?? t('workflowRecovery.noOwner') })}
                </p>}
              </details>
              <p className={css.meta}>{t('workflowRecovery.task', { id: task.id })} · {member?.name ?? assignment.sessionId} · {t('workflow.attempt', { attempt: assignment.attempt })}</p>
              <p className={css.meta}>{member?.model === undefined
                ? t('workflowRecovery.modelUnknown') : `${member.model.provider}/${member.model.model}`}</p>
              {assignment.parentTaskId !== undefined && <p className={css.meta}>{t('workflow.parentTask', { task: assignment.parentTaskId })}</p>}
              {reason !== undefined && <p className={css.meta}>{t(reason)}</p>}
              {retireWorkflowTask !== undefined && <Button size="sm" variant="outline" disabled={busy || unconfirmed || reason !== undefined}
                data-task={task.id} onClick={prepareRetirement}>
                {t('workflowRecovery.retire', { id: task.id })}
              </Button>}
            </li>
          })}
        </ul>
        <details open>
          <summary>{t('workflowRecovery.members')}</summary>
          <p className={css.meta}>{t('workflowRecovery.modelHint')}</p>
          {managerModel !== undefined && <p className={css.meta}>{t('workflowRecovery.managerModel', { model: `${managerModel.provider}/${managerModel.model}` })}</p>}
          {selectMemberModel !== undefined && <Button size="sm" variant="outline" disabled={busy || unconfirmed || selected.size === 0 || managerModel === undefined}
            onClick={applyManager}>{t('workflowRecovery.applyManager')}</Button>}
          <ul className={css.roster}>{members.map(member => <MemberModel key={member.sessionId} member={member}
            selected={selected.has(member.sessionId)} toggle={toggle} disabled={busy || unconfirmed || selectMemberModel === undefined}
            change={changeModels} result={modelResults.get(member.sessionId)} renderFactorySlot={renderFactorySlot} t={t} />)}</ul>
        </details>
      </div>}
    </Modal>
  </section>
}
