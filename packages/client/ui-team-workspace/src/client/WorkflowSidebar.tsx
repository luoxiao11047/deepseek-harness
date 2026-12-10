/** Live workflow steps and settled review records in the existing right Sidebar. */
import { useCallback, useRef, useState } from 'react'
import { Button, IconListPenOutlineRegular, MarkdownText, StateDot, Tooltip, type StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { TeamWorkspaceView, TeamWorkflowInstance, TeamWorkflowNode } from '@deepseek-ai/dsh-team-workspace/types'
import type { WorkflowCommands } from './WorkflowProgress.tsx'
import { DeliveryReviews, type TeamWorkspaceProps } from './TeamWorkspace.tsx'
import type { TeamViewInjected } from './TeamView.tsx'
import { BpmnEditor } from './BpmnEditor.tsx'
import { WorkflowRecovery, unfinishedWorkflowTasks, type WorkflowRecoveryProps, type RecoveryMember } from './WorkflowRecovery.tsx'
import type { NS, TeamKey } from './locales.ts'
import type {} from './workflow-sidebar.ts'
import css from './WorkflowSidebar.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Workflow presentation inside the retained source Session's provider. */
    'team.workflow.progress': { kind: 'single'; scope: 'session' }
  }
}

/** Plain progress data and authorized resume command for one source Session. */
export type WorkflowSidebarContentProps = PropsLocale<typeof NS> & {
  team: TeamWorkspaceView
  decide: TeamWorkspaceProps['decide']
  commands?: WorkflowCommands
  renderFactorySlot?: TeamWorkspaceProps['renderFactorySlot']
  recovery?: Omit<WorkflowRecoveryProps, 'team' | 't' | 'renderFactorySlot'>
}

const processLabels = {
  proposed: 'workflow.proposed', running: 'workflow.running', returned: 'workflow.returned', completed: 'workflow.completed',
} satisfies Record<TeamWorkflowInstance['status'], TeamKey>
const statusLabels = {
  waiting: 'workflow.waiting', ready: 'workflow.ready', completed: 'workflow.completed', skipped: 'workflow.skipped',
} satisfies Record<TeamWorkflowInstance['nodes'][number]['status'], TeamKey>
const nodeLabels = {
  start: 'workflow.node.start', end: 'workflow.node.end', agent: 'workflow.node.agent', approval: 'workflow.node.approval',
  exclusive: 'workflow.node.exclusive', parallelSplit: 'workflow.node.parallelSplit', parallelJoin: 'workflow.node.parallelJoin',
} satisfies Record<TeamWorkflowNode['kind'], TeamKey>
const statusDots: Record<TeamWorkflowInstance['nodes'][number]['status'], StateDotState> = {
  waiting: 'idle', ready: 'ongoing', completed: 'done', skipped: 'idle',
}

type WorkflowSidebarProps = PropsRuntime<'team.workflow.progress'> & PropsRenderFactories & PropsLocale<typeof NS> & InjectFace<TeamViewInjected>
type WorkflowSidebarTabProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderSlots<'team.workflow.progress'> & PropsLocale<typeof NS>
type WorkflowSidebarOpenProps = PropsRuntime<'conversation.session.header.utilities'> & PropsLocale<typeof NS>
  & InjectFace<Pick<TeamViewInjected, 'openWorkflow'>>

/**
 * Display workflow progress without answering pending human reviews.
 * @param props - Source Session projection and localized presentation.
 * @returns progress and settled review records.
 */
export const WorkflowSidebarContent = ({ team, decide, commands, renderFactorySlot, recovery, t }: WorkflowSidebarContentProps) => {
  const [diagram, setDiagram] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lock = useRef(false)
  const process = team.workflow?.status === 'proposed' ? undefined : team.workflow
  const settledReview = team.review !== undefined && team.review.status !== 'pending'
  const retainedBaseline = team.delivery?.architecture !== undefined || team.delivery?.prototype !== undefined
  const states = new Map(process?.nodes.map(state => [state.nodeId, state]))
  const departments = new Map(team.departments?.map(department => [department.id, department]))
  let approvalReady = team.review === undefined || team.review.status === 'approved'
  if (team.delivery !== undefined) approvalReady = team.delivery.prototype !== undefined
    && (team.review?.stage !== 'acceptance' || team.review.status === 'changes-requested')
  const canResume = team.enabled && team.failure === undefined && approvalReady
    && recovery?.recoveryState?.unconfirmed !== true && recovery?.recoveryState?.busy !== true
    && unfinishedWorkflowTasks(team, recovery?.board).length === 0
  const showDiagram = useCallback(() => { setDiagram(true) }, [])
  const closeDiagram = useCallback(() => { setDiagram(false) }, [])

  /** Resume the displayed returned workflow with its current revision. */
  const resume = useCallback(async () => {
    if (!canResume || process?.status !== 'returned' || commands?.start === undefined || lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      setError(await commands.start({ expectedRevision: team.revision, instanceId: process.id }))
    } catch (_error) {
      setError(t('workflow.saveFailed'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }, [canResume, commands?.start, process, team.revision, t])
  const resumeWorkflow = useCallback(() => { void resume() }, [resume])

  return <div className={css.body} data-team-workflow-sidebar="">
    {team.failure !== undefined && <p className={css.error} role="alert">{t('team.error', { message: team.failure })}</p>}
    {process !== undefined && <section className={css.progress} aria-label={process.template.name}>
      <div className={css.heading}>
        <h2>{process.template.name}</h2>
        <span className={css.meta}>{t(processLabels[process.status])}</span>
      </div>
      <div className={css.heading}>
        <span className={css.meta}>{t('workflow.version', { version: process.template.version })} · {t('workflow.attempt', { attempt: process.attempt })}</span>
        <Button size="sm" variant="outline" onClick={showDiagram}>{t('workflow.diagram')}</Button>
      </div>
      <ol className={css.steps}>
        {process.graph.nodes.map((node) => {
          const state = states.get(node.id)
          const status = state?.status ?? 'waiting'
          const department = node.departmentId === undefined ? undefined : departments.get(node.departmentId)
          const active = process.status === 'running' && status === 'ready'
          const waitingReview = active && node.kind === 'agent' && node.reviewRequired === true
            && Boolean(state?.evidence && state.reviewTasks?.length)
          return <li className={css.step} key={node.id} aria-current={active ? 'step' : undefined}>
            <span className={css.dot}><StateDot state={statusDots[status]} appearance="step" /></span>
            <details className={css.details}>
              <summary className={css.summary}>
                <span className={css.nodeName}>{node.name}</span>
                <span className={css.meta}>{t(waitingReview ? 'workflow.waitingReview' : statusLabels[status])}</span>
              </summary>
              <div className={css.nodeDetails}>
                <span className={css.meta}>{t(nodeLabels[node.kind])}{department === undefined ? '' : ` · ${department.name}`}</span>
                {node.responsibilities !== undefined && <p>{node.responsibilities}</p>}
                {node.deliverables !== undefined && node.deliverables.length > 0 && <div>
                  <span className={css.meta}>{t('workflow.expectedOutputs')}</span>
                  <ul>{node.deliverables.map((text, index) => <li key={`${index}:${text}`}>{text}</li>)}</ul>
                </div>}
                {node.writeScopes !== undefined && node.writeScopes.length > 0 && <div>
                  <span className={css.meta}>{t('workflow.allowedWrites')}</span>
                  <ul>{node.writeScopes.map((text, index) => <li key={`${index}:${text}`}>{text}</li>)}</ul>
                </div>}
                {node.completionCriteria !== undefined && <p>{node.completionCriteria}</p>}
                {state?.evidence !== undefined && <div>
                  <span className={css.meta}>{t('workflow.evidence')}</span>
                  <MarkdownText text={state.evidence} variant="compact" labels={{
                    code: { copyLabel: t('copy'), copiedLabel: t('copied'), toolbarLabels: {
                      codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap'),
                    } }, footnotes: t('markdown.footnotes'),
                  }} />
                </div>}
              </div>
            </details>
          </li>
        })}
      </ol>
      {error !== null && <p className={css.error} role="alert">{t('workflow.actionFailed', { message: error })}</p>}
      {recovery !== undefined && renderFactorySlot !== undefined && <WorkflowRecovery {...recovery} team={team}
        renderFactorySlot={renderFactorySlot} t={t} />}
      {process.status === 'returned' && commands?.start !== undefined && <Button variant="primary" size="sm" disabled={busy || !canResume}
        onClick={resumeWorkflow}>{t('workflow.resume')}</Button>}
      {diagram && <BpmnEditor key={`${process.id}:${process.template.version}`} template={process.template}
        departments={team.departments ?? []} close={closeDiagram} t={t} />}
    </section>}
    <DeliveryReviews team={team} decide={decide} canDecide={false} mode="settled" t={t}
      {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} />
    {process === undefined && !settledReview && !retainedBaseline && <p className={css.meta}>{t('workflow.noProgress')}</p>}
  </div>
}

/**
 * Read progress and permissions from the source Session provided by the tab.
 * @param props - Source Session framework hooks and bound remote actions.
 * @returns live progress and settled records.
 */
export const WorkflowSidebar = ({
  useSession, useProjection, useAccess, useSessions, useSessionStatus, useModelCatalog, useRecovery,
  retireWorkflowTask, selectMemberModel, recheckRecovery, workflowCommands, decide, renderFactorySlot, t,
}: WorkflowSidebarProps) => {
  const team = useProjection('teamWorkspace')
  const board = useProjection('agentTeam')
  const managerModel = useProjection('modelSelection')?.next ?? undefined
  const { byId, projectionsBySession } = useSessions(state => state)
  const statuses = useSessionStatus(state => state)
  const catalog = useModelCatalog(state => state)
  const recoveryState = useRecovery(state => state)
  const canStart = useAccess('teamWorkspace/startWorkflow')
  const canRetire = useAccess('teamWorkspace/retireWorkflowTask')
  const canSelectMember = useAccess('subagents/selectModelByUser')
  const child = useSession(state => state.subagent !== null)
  const open = useSession(state => state.openState)
  const openError = useSession(state => state.openError)
  if (openError !== null) return <p className={css.message} role="alert">{t('team.error', { message: openError.message })}</p>
  if (team === undefined && open !== 'open') return <div className={css.message} role="status" aria-label={t('team.loading')}>
    <StateDot state="ongoing" />
  </div>
  if (team === undefined) return <p className={css.message}>{t('workflow.noProgress')}</p>
  const members = team.members.flatMap((member): RecoveryMember[] => member.started !== true || member.sessionId === undefined ? [] : [{
    sessionId: member.sessionId, name: member.name, model: projectionsBySession[member.sessionId]?.values.modelSelection?.next ?? undefined,
    running: statuses.get(member.sessionId)?.running ?? byId[member.sessionId]?.running,
  }])
  return <WorkflowSidebarContent team={team} decide={decide} renderFactorySlot={renderFactorySlot} t={t}
    recovery={{ board, managerModel, catalog, members, recoveryState,
      ...!child && canRetire && retireWorkflowTask !== undefined ? { retireWorkflowTask } : {},
      ...!child && canSelectMember && selectMemberModel !== undefined ? { selectMemberModel } : {},
      ...!child && recheckRecovery !== undefined ? { recheckRecovery } : {},
    }}
    commands={canStart ? { start: workflowCommands.start } : {}} />
}

/**
 * Bind a workflow resource's independent source Session around its progress slot.
 * @param props - Parent tab identity, resource reader and standard Session provider.
 * @returns progress under the source Session, or a resource loading/error state.
 */
export const WorkflowSidebarTab = ({ useTabInfo, useResource, SessionProvider, renderSlot, t }: WorkflowSidebarTabProps) => {
  const { tab } = useTabInfo()
  const resource = useResource<'team-workflow'>(tab.contentId)
  if (resource.value === undefined) return <div className={css.message} role={resource.status === 'failed' ? 'alert' : 'status'} aria-label={t('team.loading')}>
    {resource.failure === undefined
      ? <StateDot state="ongoing" />
      : t('team.error', { message: resource.failure.message })}
  </div>
  return <SessionProvider session={resource.value}>{renderSlot('team.workflow.progress', {})}</SessionProvider>
}

/**
 * Keep a manual progress opener in the existing Session header.
 * @param props - Current root projection and source-bound navigation.
 * @returns the progress action when a workflow or settled review exists.
 */
export const WorkflowSidebarOpen = ({ useSession, useProjection, openWorkflow, t }: WorkflowSidebarOpenProps) => {
  const child = useSession(state => state.subagent !== null)
  const team = useProjection('teamWorkspace')
  if (child || team === undefined) return null
  const startedWorkflow = team.workflow !== undefined && team.workflow.status !== 'proposed'
  const settledReview = team.review !== undefined && team.review.status !== 'pending'
  const retainedBaseline = team.delivery?.architecture !== undefined || team.delivery?.prototype !== undefined
  if (!startedWorkflow && !settledReview && !retainedBaseline) return null
  return <Tooltip label={t('workflow.openProgress')} side="bottom" portal>
    <Button className={css.opener} size="sm" variant="outline" onClick={openWorkflow} aria-label={t('workflow.openProgress')}
      icon={<IconListPenOutlineRegular size={16} />}>
      <span className={css.openerLabel}>{t('workflow.openProgress')}</span>
    </Button>
  </Tooltip>
}

/**
 * Give workflow tabs the same progress glyph as their header opener.
 * @param props - Framework-provided tab identity.
 * @returns the existing glyph and localized tab title.
 */
export const WorkflowSidebarTitle = ({ useTabInfo }: PropsRuntime<'sidebar.right.pane.tab.title'>) => {
  const { tab } = useTabInfo()
  return <><IconListPenOutlineRegular className={css.titleIcon} size={16} />{tab.title}</>
}
