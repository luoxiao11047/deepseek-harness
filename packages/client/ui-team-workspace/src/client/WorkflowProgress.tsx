/** Inspect and decide an exact workflow instance in the root conversation. */
import { useCallback, useId, useRef, useState } from 'react'
import { Button, IconCheckOutlineRegular, IconPlusOutlineRegular, MarkdownText, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  DecideTeamWorkflowNode, ProposeTeamWorkflow, StartTeamWorkflow, TeamWorkflowInstance, TeamWorkflowNode, TeamWorkspaceView,
} from '@deepseek-ai/dsh-team-workspace/types'
import { BpmnEditor } from './BpmnEditor.tsx'
import type { NS, TeamKey } from './locales.ts'
import css from './TeamWorkspace.module.css'

/** Real-user workflow commands, with access checked separately at each occurrence. */
export type WorkflowCommands = {
  propose?: (request: ProposeTeamWorkflow) => Promise<string | null>
  start?: (request: StartTeamWorkflow) => Promise<string | null>
  decide?: (request: DecideTeamWorkflowNode) => Promise<string | null>
}

const nodeLabels = {
  start: 'workflow.node.start', end: 'workflow.node.end', agent: 'workflow.node.agent', approval: 'workflow.node.approval',
  exclusive: 'workflow.node.exclusive', parallelSplit: 'workflow.node.parallelSplit', parallelJoin: 'workflow.node.parallelJoin',
} satisfies Record<TeamWorkflowNode['kind'], TeamKey>

const processLabels = {
  proposed: 'workflow.proposed', running: 'workflow.running', returned: 'workflow.returned', completed: 'workflow.completed',
} satisfies Record<TeamWorkflowInstance['status'], TeamKey>

const statusLabels = {
  waiting: 'workflow.waiting', ready: 'workflow.ready', completed: 'workflow.completed', skipped: 'workflow.skipped',
} satisfies Record<TeamWorkflowInstance['nodes'][number]['status'], TeamKey>

/**
 * Identify prior activities on the approval's dependency paths.
 * @param process - exact running process.
 * @param target - approval activity.
 * @returns ordered completed predecessors.
 */
const predecessors = (process: TeamWorkflowInstance, target: string): TeamWorkflowNode[] => {
  const ancestors = new Set([target])
  for (const node of [...process.graph.nodes].reverse()) {
    if (ancestors.has(node.id)) for (const edge of process.graph.edges) {
      if (edge.to === node.id) ancestors.add(edge.from)
    }
  }
  const complete = new Set(process.nodes.filter(node => node.status === 'completed').map(node => node.nodeId))
  return process.graph.nodes.filter(node => node.id !== target && ancestors.has(node.id) && complete.has(node.id))
}

const Evidence = ({ text, t }: PropsLocale<typeof NS> & { text: string }) => (
  <MarkdownText text={text} variant="compact" labels={{
    code: { copyLabel: t('copy'), copiedLabel: t('copied'), toolbarLabels: {
      codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap'),
    } },
    footnotes: t('markdown.footnotes'),
  }} />
)

const ReviewNode = ({ process, node, revision, busy, run, decide, t }: PropsLocale<typeof NS> & {
  process: TeamWorkflowInstance
  node: TeamWorkflowNode
  revision: number
  busy: boolean
  run: (call: () => Promise<string | null>) => Promise<void>
  decide: NonNullable<WorkflowCommands['decide']>
}) => {
  const [returning, setReturning] = useState(false)
  const [target, setTarget] = useState('')
  const [feedback, setFeedback] = useState('')
  const prior = predecessors(process, node.id)
  const rework = prior.filter(candidate => candidate.kind === 'agent' || candidate.kind === 'start')
  const targets = node.kind === 'agent' ? [node, ...rework] : rework
  const evidence = new Map(process.nodes.map(state => [state.nodeId, state.evidence]))

  /**
   * Submit the decision for the exact version and attempt displayed with its evidence.
   * @param decision - approve the node or return to its chosen predecessor.
   */
  const submit = useCallback((decision: DecideTeamWorkflowNode['decision']) => {
    if (busy || decision === 'return' && (target === '' || feedback.trim() === '')) return
    void run(() => decide({
      expectedRevision: revision, instanceId: process.id, attempt: process.attempt, nodeId: node.id, decision,
      ...decision === 'return' ? { reworkNodeId: target, feedback: feedback.trim() } : {},
    }))
  }, [busy, target, feedback, run, decide, revision, process.id, process.attempt, node.id])
  const cancel = useCallback(() => { setReturning(false) }, [])
  const showRework = useCallback(() => { setReturning(true) }, [])
  const approve = useCallback(() => { submit('approve') }, [submit])

  return <div className={css.settings}>
    {prior.map((candidate) => {
      const text = evidence.get(candidate.id)
      return text === undefined ? null : <details key={candidate.id} className={css.workflowEvidence}>
        <summary>{t('workflow.evidenceFor', { node: candidate.name })}</summary>
        <Evidence text={text} t={t} />
      </details>
    })}
    {returning ? <form className={css.settings} onSubmit={(event) => { event.preventDefault(); submit('return') }}>
      <label className={css.field}>{t('workflow.returnTarget')}
        <select value={target} disabled={busy} required onChange={(event) => { setTarget(event.currentTarget.value) }}>
          <option value="">{t('workflow.selectPlaceholder')}</option>
          {targets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label className={css.field}>{t('review.feedback')}
        <textarea rows={3} className={css.textarea} value={feedback} required maxLength={16384} disabled={busy}
          onChange={(event) => { setFeedback(event.currentTarget.value) }} />
      </label>
      <div className={css.actions}>
        <Button disabled={busy} onClick={cancel}>{t('cancel')}</Button>
        <Button variant="primary" type="submit" disabled={busy || target === '' || feedback.trim() === ''}>{t('workflow.sendBack')}</Button>
      </div>
    </form> : <div className={css.actions}>
      <Button variant="primary" icon={<IconCheckOutlineRegular />} disabled={busy}
        onClick={approve}>{t(node.kind === 'agent' ? 'workflow.confirmCompletion' : 'workflow.approveNode')}</Button>
      {targets.length > 0 && <Button variant="outline" disabled={busy}
        onClick={showRework}>{t('workflow.return')}</Button>}
    </div>}
  </div>
}

/**
 * Display a workflow proposal or the evidence needed for its current human confirmations.
 * @param props - Session workflow, allowed human actions and the viewing region.
 * @returns full progress by default; conversation mode retains proposals and ready human confirmations.
 */
export const WorkflowProgress = ({ team, commands, mode = 'all', resumeBlocked = false, t }: PropsLocale<typeof NS> & {
  team: TeamWorkspaceView
  commands?: WorkflowCommands | undefined
  mode?: 'all' | 'conversation'
  resumeBlocked?: boolean
}) => {
  const heading = useId()
  const [selectedTemplate, setSelectedTemplate] = useState('')
  const [dialog, setDialog] = useState<{ edit: boolean; revision: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lock = useRef(false)
  const process = team.workflow
  const templates = team.templates ?? []
  const template = templates.find(candidate => candidate.id === selectedTemplate)
  const canPropose = commands?.propose !== undefined && process?.status !== 'running'
  const states = new Map(process?.nodes.map(state => [state.nodeId, state]))
  const nodes = process?.graph.nodes.map((node) => {
    const state = states.get(node.id)
    const status = state?.status ?? 'waiting'
    const waitingForConfirmation = node.kind === 'agent' && node.reviewRequired === true
      && Boolean(state?.evidence && state.reviewTasks?.length)
    const ready = process.status === 'running' && status === 'ready' && (node.kind === 'approval' || waitingForConfirmation)
    return { node, state, status, waitingForConfirmation, ready }
  }) ?? []
  const visibleNodes = mode === 'conversation' && process?.status !== 'proposed' ? nodes.filter(item => item.ready) : nodes

  /**
   * Run one revisioned human action and retain visible progress on errors.
   * @param action - Remote command previously bound to the current Session.
   */
  const run = useCallback(async (action: () => Promise<string | null>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      setError(await action())
    } catch (_error) {
      setError(t('workflow.saveFailed'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }, [t])
  const viewDiagram = useCallback(() => { setDialog({ edit: false, revision: team.revision }) }, [team.revision])
  const editDiagram = useCallback(() => { setDialog({ edit: true, revision: team.revision }) }, [team.revision])
  const closeDiagram = useCallback(() => { setDialog(null) }, [])
  const start = useCallback(() => {
    const command = commands?.start
    if (process === undefined || command === undefined || process.status === 'returned' && resumeBlocked) return
    void run(() => command({ expectedRevision: team.revision, instanceId: process.id }))
  }, [commands?.start, process, resumeBlocked, run, team.revision])
  const propose = useCallback(() => {
    const command = commands?.propose
    if (template === undefined || command === undefined) return
    void run(() => command({ expectedRevision: team.revision, template }))
  }, [commands?.propose, template, run, team.revision])
  const saveProposal = useCallback((edited: TeamWorkflowInstance['template']) => {
    const command = commands?.propose
    return dialog === null || command === undefined ? Promise.resolve(t('settings.conflict'))
      : command({ expectedRevision: dialog.revision, template: edited })
  }, [commands?.propose, dialog, t])
  if (process === undefined && (!canPropose || templates.length === 0)) return null
  if (mode === 'conversation' && process !== undefined && process.status !== 'proposed' && visibleNodes.length === 0) return null

  return <section className={css.section} aria-labelledby={heading} data-team-workflow="">
    <div className={css.sectionHead}>
      <h2 id={heading}>{t('workflow.title')}</h2>
      {process !== undefined && (mode === 'all' || process.status === 'proposed') && <Button size="sm" variant="outline" onClick={viewDiagram}>
        {t('workflow.diagram')}
      </Button>}
    </div>
    {templates.length > 0 && canPropose && <div className={css.workflowPicker}>
      <label className={css.field}>{t('workflow.template')}
        <select value={selectedTemplate} disabled={busy} onChange={(event) => { setSelectedTemplate(event.currentTarget.value) }}>
          <option value="">{t('workflow.selectPlaceholder')}</option>
          {templates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <Button variant="primary" icon={<IconPlusOutlineRegular />} disabled={busy || template === undefined}
        onClick={propose}>
        {t('workflow.useTemplate')}
      </Button>
    </div>}
    {error !== null && <p className={css.error} role="alert">{t('workflow.actionFailed', { message: error })}</p>}
    {process !== undefined && <div className={css.workflowProcess}>
      <div className={css.sectionHead}>
        <h3>{process.template.name}</h3>
        <span className={css.meta}>
          {t('workflow.version', { version: process.template.version })} · {t('workflow.attempt', { attempt: process.attempt })} · {t(processLabels[process.status])}
        </span>
      </div>
      <ol className={css.workflowNodes}>
        {visibleNodes.map(({ node, state, status, waitingForConfirmation, ready }) => {
          const department = team.departments?.find(item => item.id === node.departmentId)
          return <li key={node.id} className={css.workflowNode}>
            <div className={css.sectionHead}>
              <div className={css.activityIdentity}><strong>{node.name}</strong>
                <span className={css.meta}>{t(nodeLabels[node.kind])}{department === undefined ? '' : ` · ${department.name}`}</span>
              </div>
              <span className={css.state}>
                <StateDot state={status === 'ready' ? 'ongoing' : status === 'completed' ? 'done' : 'idle'} />
                {t(ready && waitingForConfirmation ? 'workflow.waitingReview' : statusLabels[status])}
              </span>
            </div>
            {node.responsibilities !== undefined && <p className={css.prose}>{node.responsibilities}</p>}
            {node.deliverables !== undefined && node.deliverables.length > 0 && <div>
              <span className={css.meta}>{t('workflow.expectedOutputs')}</span>
              <ul className={css.departmentMembers}>{node.deliverables.map((value, index) => <li key={`${index}:${value}`}>{value}</li>)}</ul>
            </div>}
            {node.writeScopes !== undefined && node.writeScopes.length > 0 && <div>
              <span className={css.meta}>{t('workflow.allowedWrites')}</span>
              <ul className={css.departmentMembers}>{node.writeScopes.map((value, index) => <li key={`${index}:${value}`}>{value}</li>)}</ul>
            </div>}
            {node.completionCriteria !== undefined && <p className={css.prose}>{node.completionCriteria}</p>}
            {state?.evidence !== undefined && <details className={css.workflowEvidence} open={ready && waitingForConfirmation || undefined}>
              <summary>{t('workflow.evidence')}</summary><Evidence text={state.evidence} t={t} />
            </details>}
            {ready && commands?.decide !== undefined && <ReviewNode key={`${process.id}:${process.attempt}:${node.id}`}
              process={process} node={node} revision={team.revision} busy={busy} run={run} decide={commands.decide} t={t} />}
          </li>
        })}
      </ol>
      <div className={css.actions}>
        {canPropose && process.status === 'proposed' && <Button variant="outline" size="sm" disabled={busy}
          onClick={editDiagram}>{t('workflow.edit')}</Button>}
        {(process.status === 'proposed' || process.status === 'returned') && commands?.start !== undefined
          && <Button variant="primary" size="sm" disabled={busy || process.status === 'returned' && resumeBlocked} onClick={start}>
            {t(process.status === 'returned' ? 'workflow.resume' : 'workflow.startWorkflow')}
          </Button>}
      </div>
      {dialog !== null && <BpmnEditor key={`${process.id}:${process.template.version}`}
        template={dialog.edit ? { ...process.template, version: process.template.version + 1 } : process.template}
        departments={team.departments ?? []} stale={dialog.edit && dialog.revision !== team.revision}
        {...dialog.edit && commands?.propose !== undefined ? { save: saveProposal } : {}}
        close={closeDiagram} t={t} />}
    </div>}
  </section>
}
