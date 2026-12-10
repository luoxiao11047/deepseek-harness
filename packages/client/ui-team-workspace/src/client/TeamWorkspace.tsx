/** Roster, requirements decisions, task board and activity for one root conversation. */
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type UIEvent } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  DecideTeamReview, ReleaseTeamAssignment, TeamActivityEntry, TeamDeliverableArtifact, TeamReviewView,
  TeamProfileSettings, TeamWorkspaceMember, TeamWorkspaceView,
} from '@deepseek-ai/dsh-team-workspace/types'
import type {} from '@deepseek-ai/dsh-client-ui-agent-team/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import {
  Button, IconCheckOutlineRegular, IconStopFillRegular, Modal, StateDot, type StateDotState,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamActivitySnapshot } from './activity.ts'
import type { NS, TeamKey } from './locales.ts'
import { AssignmentRecovery } from './AssignmentRecovery.tsx'
import { TeamMarkdown } from './TeamMarkdown.tsx'
import { TeamDefaultsAction } from './TeamDefaultsAction.tsx'
import { MemberAvatar, type AvatarResourceHook } from './MemberAvatar.tsx'
import { WorkflowProgress, type WorkflowCommands } from './WorkflowProgress.tsx'
import { WorkflowRecovery, unfinishedWorkflowTasks, type WorkflowRecoveryProps } from './WorkflowRecovery.tsx'
import css from './TeamWorkspace.module.css'

/** Member presentation over the saved roster and current child Session. */
export interface MemberRow {
  config: TeamWorkspaceMember
  modelLabel: string
  state: 'waiting' | 'running' | 'idle' | 'completed' | 'interrupted' | 'failed'
  unavailable: boolean
}

/** Plain data and user actions for the selected Team view. */
export interface TeamWorkspaceProps extends PropsLocale<typeof NS>, Pick<PropsRenderFactories, 'renderFactorySlot'> {
  rootId: SessionId
  team: TeamWorkspaceView
  members: readonly MemberRow[]
  activity: TeamActivitySnapshot
  decide: (workspaceRevision: number, reviewRevision: number, decision: DecideTeamReview['decision'], feedback?: string) => Promise<string | null>
  openSession: (sessionId: SessionId) => void
  retry: () => void
  loadOlder: () => void
  canDecide?: boolean
  applyDefaults?: () => Promise<string | null>
  stop?: () => Promise<string | null>
  releaseAssignment?: (request: ReleaseTeamAssignment) => Promise<string | null>
  profile?: TeamProfileSettings | undefined
  useResource?: AvatarResourceHook | undefined
  workflowCommands?: WorkflowCommands | undefined
  recovery?: Omit<WorkflowRecoveryProps, 'team' | 't' | 'renderFactorySlot'>
}

const statusKey = {
  waiting: 'member.waiting', running: 'member.running', idle: 'member.idle',
  completed: 'member.completed', interrupted: 'member.interrupted', failed: 'member.failed',
} satisfies Record<MemberRow['state'], TeamKey>

const dotState = {
  waiting: 'idle', running: 'ongoing', idle: 'idle', completed: 'done', interrupted: 'warning', failed: 'error',
} satisfies Record<MemberRow['state'], StateDotState>

const reviewKey = {
  pending: 'review.pending', approved: 'review.approved', 'changes-requested': 'review.changesRequested',
} satisfies Record<TeamReviewView['status'], TeamKey>

const activityKey = {
  message: 'activity.message', task: 'activity.task', execution: 'activity.execution',
  review: 'activity.review', assignment: 'activity.assignment', organization: 'activity.organization',
} satisfies Record<TeamActivityEntry['kind'], TeamKey>
const FOLLOW_THRESHOLD_PX = 24

/**
 * Focus an opened form without summoning a touch keyboard.
 * @param element - form container mounted in response to an action.
 */
const focusForm = (element: HTMLElement | null) => { element?.focus() }

const ExpandArtifactButton = ({ kind, expand, label }: {
  kind: string
  expand: (kind: string) => void
  label: string
}) => {
  const open = useCallback(() => { expand(kind) }, [expand, kind])
  return <Button size="sm" variant="outline" onClick={open}>{label}</Button>
}

const OpenSessionButton = ({ id, openSession, label, variant = 'ghost' }: {
  id: SessionId
  openSession: TeamWorkspaceProps['openSession']
  label: string
  variant?: 'ghost' | 'outline'
}) => {
  const open = useCallback(() => { openSession(id) }, [id, openSession])
  return <Button size="sm" variant={variant} onClick={open}>{label}</Button>
}

/**
 * Render the exact proposal and submit a user decision against the displayed revisions.
 * @param props - current proposal, workspace revision, decision command and localized labels.
 * @returns the requirements card.
 */
export const Requirements = ({ review, revision, decide, canDecide, t, renderFactorySlot, members = [] }: {
  review: TeamReviewView
  revision: number
  decide: TeamWorkspaceProps['decide']
  canDecide: boolean
  t: TeamWorkspaceProps['t']
  renderFactorySlot?: TeamWorkspaceProps['renderFactorySlot']
  members?: readonly TeamWorkspaceMember[]
}) => {
  const heading = useId()
  const feedbackId = useId()
  const [returning, setReturning] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const names = new Map(members.map(member => [member.id, member.name]))
  const { stage, scope } = review
  const titleKey = stage === undefined ? 'review.title' : `review.${stage}.title` as const
  const confirmKey = stage === undefined ? 'review.confirm' : `review.${stage}.confirm` as const
  const returnKey = stage === undefined ? 'review.return' : `review.${stage}.return` as const
  const artifacts: (TeamDeliverableArtifact & { label?: string })[] | undefined = review.scope === undefined
    ? review.artifacts?.map(artifact => ({ ...artifact, label: t(`artifact.${artifact.kind}`) }))
    : review.artifacts
  const selected = artifacts?.find(artifact => artifact.kind === expanded)

  /**
   * Keep feedback and proposal visible if the submitted decision is rejected.
   * @param decision - user's decision on the card's proposal.
   */
  const submit = useCallback(async (decision: DecideTeamReview['decision']) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      setError(await (decision === 'approve'
        ? decide(revision, review.revision, decision)
        : decide(revision, review.revision, decision, feedback.trim())))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [decide, feedback, review.revision, revision])
  const approve = useCallback(() => { void submit('approve') }, [submit])
  const startReturn = useCallback(() => { setReturning(true) }, [])
  const cancelReturn = useCallback(() => { setReturning(false) }, [])
  const closePreview = useCallback(() => { setExpanded(null) }, [])

  return (
    <section aria-labelledby={heading} className={css.section}>
      <div className={css.sectionHead}>
        <h2 id={heading}>{stage === undefined && scope !== undefined ? scope.label : t(titleKey)}</h2>
        <span className={css.meta}>{t('review.revision', { revision: review.revision })} · {t(reviewKey[review.status])}</span>
      </div>
      <div className={css.card}>
        {review.baseRevision !== undefined && <p className={css.meta}>{t('review.baseRevision', { revision: review.baseRevision })}</p>}
        {review.deliveryRound !== undefined && <p className={css.meta}>{t('review.round', { round: review.deliveryRound })}</p>}
        {scope !== undefined && <div className={css.reviewScope}>
          {stage !== undefined && <p className={css.prose}>{scope.label}</p>}
          <p className={css.meta}>{scope.reason}</p>
        </div>}
        <div className={css.reviewDocument} data-team-review-document="" tabIndex={0} aria-labelledby={heading}>
          <TeamMarkdown text={review.content} t={t} {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} />
          {review.feedback && <TeamMarkdown text={review.feedback} t={t}
            {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} />}
        </div>
        {artifacts !== undefined && artifacts.length > 0 && (
          <div className={css.artifacts}>
            {artifacts.map(artifact => (
              <figure className={css.artifact} key={artifact.kind}>
                <figcaption className={css.sectionHead}>
                  <div className={css.artifactIdentity}><h3>{artifact.title}</h3>
                    <span className={css.meta}>{artifact.label === undefined ? '' : `${artifact.label} · `}
                      {names.get(artifact.memberId) ?? artifact.memberId}</span></div>
                  <ExpandArtifactButton kind={artifact.kind} expand={setExpanded} label={t('artifact.expand')} />
                </figcaption>
                <div className={css.artifactPreview}>
                  {renderFactorySlot?.('document.html.inline', {
                    html: artifact.html, title: artifact.title, documentId: `team-review-${review.revision}-${artifact.kind}`,
                    interactive: stage === 'prototype' && artifact.kind === 'prototype',
                  })}
                </div>
              </figure>
            ))}
          </div>
        )}
        {review.reports?.map(report => (
          <section className={css.report} key={report.area}>
            <div className={css.sectionHead}><h3>{t(`report.${report.area}`)}</h3>
              <span className={css.meta}>{names.get(report.memberId) ?? report.memberId} · {t('report.passed')}</span></div>
            <TeamMarkdown text={report.content} t={t} {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} />
          </section>
        ))}
        {review.status === 'pending' && canDecide && (
          returning ? (
            <form ref={focusForm} tabIndex={-1} className={css.form} onSubmit={(event) => { event.preventDefault(); void submit('request_changes') }}>
              <label htmlFor={feedbackId}>{t('review.feedback')}</label>
              <textarea id={feedbackId} className={css.textarea} rows={3} required disabled={busy}
                value={feedback} onChange={(event) => { setFeedback(event.currentTarget.value) }} />
              <div className={css.actions}>
                <Button variant="primary" type="submit" disabled={busy || feedback.trim() === ''}>{t('review.sendFeedback')}</Button>
                <Button disabled={busy} onClick={cancelReturn}>{t('cancel')}</Button>
              </div>
            </form>
          ) : (
            <div className={css.actions}>
              <Button variant="primary" icon={<IconCheckOutlineRegular />} disabled={busy} onClick={approve}>
                {t(stage === undefined && scope !== undefined ? 'review.acceptance.confirm' : confirmKey)}
              </Button>
              <Button variant="outline" disabled={busy} onClick={startReturn}>{t(returnKey)}</Button>
            </div>
          )
        )}
        {error !== null && <p role="alert" className={css.error}>{t('review.error', { message: error })}</p>}
      </div>
      {selected !== undefined && (
        <Modal open title={selected.title} closeLabel={t('close')} onClose={closePreview}
          className={css.previewDialog ?? ''} contentClassName={css.previewDialogContent ?? ''}>
          {renderFactorySlot?.('document.html.inline', {
            html: selected.html, title: selected.title, documentId: `team-review-${review.revision}-${selected.kind}-expanded`,
            interactive: stage === 'prototype' && selected.kind === 'prototype',
          })}
        </Modal>
      )}
    </section>
  )
}

/**
 * Display pending decisions, settled references or both for the selected viewing region.
 * @param props - current and approved packages, exact decision revisions, display mode and preview renderer.
 * @returns reviews matching the region's display mode; the Team page defaults to all reviews.
 */
export const DeliveryReviews = ({ team, decide, canDecide = false, renderFactorySlot, mode = 'all', t }: Pick<TeamWorkspaceProps,
  'team' | 'decide' | 'canDecide' | 't'> & {
    renderFactorySlot?: TeamWorkspaceProps['renderFactorySlot']
    mode?: 'all' | 'pending' | 'settled'
  }) => {
  const decisionAvailable = canDecide && team.enabled && team.failure === undefined
    && (team.delivery === undefined || team.review?.stage !== undefined)
  const baselines = [team.delivery?.architecture, team.delivery?.prototype]
    .filter((review): review is TeamReviewView => review !== undefined && review.revision !== team.review?.revision)
  const showCurrent = team.review !== undefined
    && (mode === 'all' || (team.review.status === 'pending') === (mode === 'pending'))
  return <>
    {mode !== 'pending' && baselines.map(review => <details className={css.baseline} key={review.revision}>
      <summary>{t(review.stage === 'architecture' ? 'review.architecture.approved' : 'review.prototype.approved', { revision: review.revision })}</summary>
      <Requirements review={review} revision={team.revision} decide={decide} canDecide={false} members={team.members}
        {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} t={t} />
    </details>)}
    {showCurrent && team.review !== undefined && <Requirements key={team.review.revision} review={team.review} revision={team.revision}
      decide={decide} canDecide={decisionAvailable} members={team.members}
      {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} t={t} />}
  </>
}

/**
 * Show the paged feed with persistent source identity and participant filtering.
 * @param props - visible activity, roster, navigation and paging callbacks.
 * @returns the collaboration activity section.
 */
export const Activity = ({ activity, members, manager, profile, useResource, rootId, openSession, retry, loadOlder,
  t, renderFactorySlot, conversation = false, window }: Pick<
    TeamWorkspaceProps, 'activity' | 'profile' | 'useResource' | 'rootId' | 'openSession' | 'retry' | 'loadOlder' | 't'
  > & {
    renderFactorySlot?: TeamWorkspaceProps['renderFactorySlot']
    members: readonly Pick<MemberRow, 'config'>[]
    manager?: TeamWorkspaceView['manager']
    conversation?: boolean
    window?: { from?: number; until?: number; first: boolean }
  }) => {
  const heading = useId()
  const filterId = useId()
  const [filter, setFilter] = useState<string>('')
  const scroll = useRef<HTMLDivElement>(null)
  const position = useRef<{ following: boolean; height: number; first: string | undefined; filter: string }>({
    following: true, height: 0, first: undefined, filter: '',
  })
  const chronological = useMemo(() => [...activity.entries].reverse(), [activity.entries])
  const { names, conversations } = useMemo(() => {
    const names = new Map<SessionId, string>([[rootId, manager?.name ?? t('coordinator')]])
    const conversations = new Set<SessionId>([rootId])
    const roles = new Map<string, number>()
    for (const { config } of members) roles.set(config.role, (roles.get(config.role) ?? 0) + 1)
    for (const { config } of members) {
      if (config.sessionId === undefined) continue
      names.set(config.sessionId, !conversation ? config.name : roles.get(config.role) === 1
        ? config.role : t('activity.roleName', { role: config.role, name: config.name }))
      if (config.started === true) conversations.add(config.sessionId)
    }
    return { names, conversations }
  }, [members, manager?.name, rootId, conversation, t])
  const from = window?.from
  const until = window?.until
  const dialogue = useMemo(() => !conversation ? chronological : chronological.filter((entry) => {
    if (from !== undefined && entry.time < from) return false
    if (until !== undefined && entry.time >= until) return false
    const sender = entry.senderSessionId ?? entry.sourceSessionId
    if (sender === rootId || !conversations.has(sender)) return false
    return entry.kind === 'message' || (entry.kind === 'execution' && entry.executionState !== undefined)
  }), [chronological, conversation, from, until, rootId, conversations])
  const entries = useMemo(() => filter === '' ? dialogue : dialogue.filter(entry => (
    entry.senderSessionId === filter || entry.recipientSessionId === filter || entry.sourceSessionId === filter
  )), [dialogue, filter])
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }), [])
  const nameOf = (id: SessionId) => names.get(id) ?? id
  const memberBySession = useMemo(() => new Map(members.map(({ config }) => [config.sessionId, config])), [members])
  const profileById = useMemo(() => new Map(profile?.members.map(config => [config.id, config])), [profile])

  /**
   * Show the current avatar of a known sender, falling back to their Session snapshot.
   * @param entry - actual sender and source identities from recorded activity.
   * @returns an avatar for company participants.
   */
  const senderAvatar = (entry: TeamActivityEntry) => {
    const sender = entry.senderSessionId ?? entry.sourceSessionId
    if (sender === rootId) return <MemberAvatar name={nameOf(sender)} manager compact useResource={useResource}
      avatar={profile === undefined ? manager?.avatar : profile.manager?.avatar} rootId={profile === undefined ? rootId : undefined} />
    const employee = memberBySession.get(sender)
    if (employee === undefined) return null
    const config = profileById.get(employee.id)
    return <MemberAvatar name={employee.name} compact useResource={useResource}
      avatar={config === undefined ? employee.avatar : config.avatar} rootId={config === undefined ? rootId : undefined} />
  }

  /** Remember whether this activity window's reader is following the latest messages. */
  const recordScroll = (event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget
    position.current.following = element.scrollHeight - element.clientHeight - element.scrollTop <= FOLLOW_THRESHOLD_PX
    position.current.height = element.scrollHeight
  }

  // Prepending Markdown changes the measured content height; compensate before paint while native anchoring is disabled.
  useLayoutEffect(() => {
    const element = scroll.current
    if (element === null) return
    const first = entries[0]
    const firstKey = first === undefined ? undefined : `${first.sourceSessionId}:${first.seq}`
    const previous = position.current
    const filterChanged = previous.filter !== filter
    const prepended = !filterChanged && previous.first !== undefined && firstKey !== previous.first
      && entries.some(entry => `${entry.sourceSessionId}:${entry.seq}` === previous.first)
    const height = element.scrollHeight
    if (prepended) element.scrollTop += height - previous.height
    else if (filterChanged || previous.following) element.scrollTop = Math.max(0, height - element.clientHeight)
    if (filterChanged) previous.following = true
    previous.height = height
    previous.first = firstKey
    previous.filter = filter
  })

  if (conversation) {
    const controls = window === undefined || window.first
    if (entries.length === 0 && (!controls || (activity.phase === 'ready' && activity.error === undefined && !activity.hasMore))) return null
    return <div className={css.dialogue} data-team-dialogue="">
      {controls && activity.hasMore && <div><Button size="sm" variant="outline" disabled={activity.loadingOlder} onClick={loadOlder}>{t('activity.older')}</Button></div>}
      {controls && activity.error !== undefined && <div className={css.notice}>
        <p className={css.error} role="alert">{t('activity.error', { message: activity.error })}</p>
        <Button size="sm" variant="outline" onClick={retry}>{t('retry')}</Button>
      </div>}
      {controls && activity.phase === 'loading' && <p className={css.meta} role="status">{t('activity.loading')}</p>}
      {entries.map((entry) => {
        const sender = nameOf(entry.senderSessionId ?? entry.sourceSessionId)
        const recipient = entry.recipientSessionId === undefined ? undefined : nameOf(entry.recipientSessionId)
        const time = new Date(entry.time)
        return <article className={css.dialogueRow} key={`${entry.sourceSessionId}:${entry.seq}`} data-kind={entry.kind}
          data-source-session={entry.sourceSessionId} data-source-seq={entry.seq}>
          <div className={css.activityIdentity}>
            {senderAvatar(entry)}
            <strong>{t('activity.speaker', { sender })}</strong>
            {recipient !== undefined && <span className={css.meta}>{t('activity.recipient', { recipient })}</span>}
            {entry.executionState !== undefined && <span className={css.meta}>{t(statusKey[entry.executionState])}</span>}
          </div>
          {entry.kind === 'message' && <div className={css.activityBody}>
            <TeamMarkdown text={entry.text} t={t} {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} />
          </div>}
          <details className={css.dialogueSource}><summary>{t('activity.sourceDetails')} · <time dateTime={time.toISOString()}>{dateFormat.format(time)}</time></summary>
            <div className={css.actions}><span title={entry.sourceSessionId}>{t('activity.sourceName', { name: nameOf(entry.sourceSessionId) })}</span>
              {conversations.has(entry.sourceSessionId) && <OpenSessionButton id={entry.sourceSessionId} openSession={openSession} label={t('activity.source')} />}
            </div>
          </details>
        </article>
      })}
    </div>
  }

  return (
    <section aria-labelledby={heading} className={css.section}>
      <div className={css.sectionHead}>
        <h2 id={heading}>{t('activity.title')}</h2>
        {names.size > 1 && (
          <div className={css.filter}>
            <label htmlFor={filterId}>{t('activity.filter')}</label>
            <select id={filterId} value={filter} onChange={(event) => { setFilter(event.currentTarget.value) }}>
              <option value="">{t('activity.all')}</option>
              {Array.from(names, ([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </div>
        )}
      </div>
      {activity.error !== undefined && (
        <div className={css.notice}>
          <p className={css.error} role="alert">{t('activity.error', { message: activity.error })}</p>
          <Button variant="outline" size="sm" onClick={retry}>{t('retry')}</Button>
        </div>
      )}
      <div ref={scroll} className={css.activityScroll} data-team-activity-scroll="" tabIndex={0}
        aria-labelledby={heading} onScroll={recordScroll}>
        <div className={css.activityContent}>
          {activity.hasMore && <Button variant="outline" size="sm" disabled={activity.loadingOlder} onClick={loadOlder}>{t('activity.older')}</Button>}
          {activity.phase === 'loading' && <div className={css.meta} role="status">{t('activity.loading')}</div>}
          {activity.phase === 'ready' && entries.length === 0 && <p className={css.meta}>{t('activity.empty')}</p>}
          {entries.length > 0 && (
            <ol className={css.feed}>
              {entries.map((entry) => {
                const sender = nameOf(entry.senderSessionId ?? entry.sourceSessionId)
                const recipient = entry.recipientSessionId === undefined ? undefined : nameOf(entry.recipientSessionId)
                const time = new Date(entry.time)
                return (
                  <li key={`${entry.sourceSessionId}:${entry.seq}`} className={css.activity} data-kind={entry.kind}
                    data-source-session={entry.sourceSessionId} data-source-seq={entry.seq}>
                    <div className={css.sectionHead}>
                      <div className={css.activityIdentity}>
                        {senderAvatar(entry)}
                        <span>{recipient === undefined ? sender : t('activity.route', { sender, recipient })}</span>
                        <span className={css.meta}>{t(activityKey[entry.kind])}</span>
                        {entry.phase !== undefined && <span className={css.meta}>{t(entry.phase === 'planning' ? 'activity.planning' : 'activity.execution')}</span>}
                        {entry.executionState !== undefined && <span className={css.meta}>{t(statusKey[entry.executionState])}</span>}
                      </div>
                      <time className={css.meta} dateTime={time.toISOString()}>{dateFormat.format(time)}</time>
                    </div>
                    <div className={css.activityBody}>
                      <TeamMarkdown text={entry.text} t={t} {...renderFactorySlot === undefined ? {} : { renderFactorySlot }} />
                    </div>
                    <div className={css.actions}>
                      <span className={css.meta} title={entry.sourceSessionId}>{t('activity.sourceName', { name: nameOf(entry.sourceSessionId) })}</span>
                      {entry.parentTaskId !== undefined && <span className={css.meta}>
                        {t('workflow.parentTask', { task: entry.parentTaskId })}
                      </span>}
                      {conversations.has(entry.sourceSessionId) && (
                        <OpenSessionButton id={entry.sourceSessionId} openSession={openSession} label={t('activity.source')} />
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
        </div>
      </div>
    </section>
  )
}

/**
 * Render the saved roster, requirements review and observed collaboration.
 * @param props - the current root, participants, activity and user commands.
 * @returns the selected Team conversation view.
 */
export const TeamWorkspace = ({
  rootId, team, members, activity, decide, openSession, retry, loadOlder, renderFactorySlot,
  canDecide = true, applyDefaults, stop, releaseAssignment, profile, useResource, workflowCommands, recovery, t,
}: TeamWorkspaceProps) => {
  const membersHeading = useId()
  const tasksHeading = useId()
  const [stopError, setStopError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const stopLock = useRef(false)

  /** Request interruption of active coordinator and member work. */
  const stopTeam = useCallback(async () => {
    if (stop === undefined || stopLock.current) return
    stopLock.current = true
    setStopping(true)
    setStopError(null)
    try {
      setStopError(await stop())
    } finally {
      stopLock.current = false
      setStopping(false)
    }
  }, [stop])
  const stopWork = useCallback(() => { void stopTeam() }, [stopTeam])

  return (
    <div className={css.page} data-team-workspace="">
      {team.failure !== undefined && <p className={css.error} role="alert">{t('team.error', { message: team.failure })}</p>}
      <DeliveryReviews team={team} decide={decide} canDecide={canDecide} renderFactorySlot={renderFactorySlot} t={t} />
      <WorkflowProgress team={team} commands={workflowCommands}
        resumeBlocked={unfinishedWorkflowTasks(team, recovery?.board).length > 0} t={t} />
      {recovery !== undefined && <WorkflowRecovery {...recovery} team={team} renderFactorySlot={renderFactorySlot} t={t} />}
      <section aria-labelledby={membersHeading} className={css.section}>
        <div className={css.sectionHead}>
          <h2 id={membersHeading}>{t('members.title')}</h2>
          <div className={css.actions}>
            {stop !== undefined && <Button variant="outline" size="sm" icon={<IconStopFillRegular />} disabled={stopping}
              onClick={stopWork}>{t('team.stop')}</Button>}
            {applyDefaults !== undefined && <TeamDefaultsAction applyDefaults={applyDefaults} t={t} />}
          </div>
        </div>
        {stopError !== null && <p className={css.error} role="alert">{t('team.stopError', { message: stopError })}</p>}
        <p className={css.meta}>{t('team.settingsGuide')}</p>
        {members.length > 0 && (
          <ul className={css.roster}>
            <li className={css.member}>
              <div className={css.activityIdentity}>
                <MemberAvatar name={team.manager?.name ?? t('coordinator')} manager useResource={useResource}
                  avatar={profile === undefined ? team.manager?.avatar : profile.manager?.avatar}
                  rootId={profile === undefined ? rootId : undefined} />
                <strong>{team.manager?.name ?? t('coordinator')}</strong>
                {team.manager?.name !== undefined && <span className={css.meta}>{t('coordinator')}</span>}
              </div>
            </li>
            {members.map(({ config, modelLabel, state, unavailable }) => {
              const current = profile?.members.find(member => member.id === config.id)
              const department = team.departments?.find(item => item.id === config.departmentId)
              return (
                <li key={config.id} className={css.member}>
                  <div className={css.identity}>
                    <div className={css.activityIdentity}>
                      <MemberAvatar name={config.name} avatar={current === undefined ? config.avatar : current.avatar}
                        rootId={current === undefined ? rootId : undefined} useResource={useResource} />
                      <strong>{config.name}</strong>
                    </div>
                    <span className={css.meta}>{config.role}</span>
                    {department !== undefined && <span className={css.meta}>
                      {department.name}{department.leaderMemberId === config.id ? ` · ${t('departments.leader')}` : ''}
                    </span>}
                    <span className={css.meta}>{modelLabel}</span>
                    <p className={css.prose}>{config.instructions}</p>
                    {unavailable && <span className={css.error}>{t('member.modelUnavailable')}</span>}
                  </div>
                  <div className={css.memberActions}>
                    <span className={css.state}><StateDot state={dotState[state]} />{t(statusKey[state])}</span>
                    {config.started === true && config.sessionId !== undefined && (
                      <OpenSessionButton id={config.sessionId} openSession={openSession} label={t('member.open')} variant="outline" />
                    )}
                    {releaseAssignment !== undefined && config.recoveryRequestId !== undefined && (
                      <AssignmentRecovery key={config.recoveryRequestId} memberName={config.name} requestId={config.recoveryRequestId}
                        revision={team.revision} release={releaseAssignment} t={t} />
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
      {team.enabled && (
        <>
          <section aria-labelledby={tasksHeading} className={css.section}>
            <div className={css.sectionHead}><h2 id={tasksHeading}>{t('tasks.title')}</h2></div>
            {renderFactorySlot('agentTeam.board', {})}
          </section>
          <Activity activity={activity} members={members} rootId={rootId} manager={team.manager}
            profile={profile} useResource={useResource} openSession={openSession} retry={retry} loadOlder={loadOlder}
            renderFactorySlot={renderFactorySlot} t={t} />
        </>
      )}
    </div>
  )
}
