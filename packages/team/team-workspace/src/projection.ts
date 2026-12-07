/** Role team roster, exact review revision, and dispatch recovery checkpoints. */
import type { SessionEvent, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { TeamWorkspaceView, TeamAssignment, TeamMemberId, TeamReview } from './types.ts'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { MemberCapabilities } from './capabilities.ts'
import * as schema from './schemas.ts'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { isDeepStrictEqual } from 'node:util'

/** Prefix of the text block linking a member's input to its accepted dispatch token. */
export const DISPATCH_MARKER_PREFIX = 'Workspace dispatch: '

/**
 * Check staged proposal contents against the current approved baselines and roster.
 * @param view - Current team decisions and roster.
 * @param review - Complete pending proposal.
 * @param assignments - Accepted task deliveries available to validate internal report references.
 */
export const validateDeliveryReview = (
  view: TeamWorkspaceView,
  review: TeamReview,
  assignments: readonly TeamAssignment[],
): void => {
  const fail = (message: string, code = 'INVALID_REVIEW'): never => {
    throw new HarnessError(message, 'TEAM_WORKSPACE_' + code)
  }
  if (!review.stage) {
    if (view.delivery) fail('Staged delivery requires an explicit review stage', 'STAGE_REQUIRED')
    if (review.baseRevision !== undefined || review.artifacts !== undefined || review.reports !== undefined ||
      review.deliveryRound !== undefined) fail('Review evidence requires an explicit stage')
    return
  }
  if (view.review?.stage === 'acceptance' && view.review.status === 'approved' && review.stage === 'acceptance')
    fail('Final delivery is complete; propose new architecture or a prototype before further acceptance', 'DELIVERY_FROZEN')
  const known = new Set(view.members.map(member => member.id))
  if (review.artifacts?.some(artifact => !known.has(artifact.memberId)) ||
    review.reports?.some(report => !known.has(report.memberId))) fail('Review authors must be configured roster members')
  switch (review.stage) {
    case 'architecture': {
      const kinds = new Set(review.artifacts?.map(artifact => artifact.kind))
      if (review.baseRevision !== undefined || review.deliveryRound !== undefined || review.reports !== undefined ||
        review.artifacts?.length !== 3 || !kinds.has('product-architecture') ||
        !kinds.has('project-architecture') || !kinds.has('technical-architecture'))
        fail('Architecture requires exactly the product, project and technical HTML/SVG artifacts')
      break
    }
    case 'prototype':
      if (!view.delivery?.architecture || review.baseRevision !== view.delivery.architecture.revision)
        fail('Prototype requires the current approved architecture revision', 'APPROVAL_REQUIRED')
      if (review.deliveryRound !== undefined || review.reports !== undefined || review.artifacts?.length !== 1 ||
        review.artifacts[0]?.kind !== 'prototype') fail('Prototype requires exactly one complete HTML artifact')
      break
    case 'acceptance': {
      if (!view.delivery?.prototype || review.baseRevision !== view.delivery.prototype.revision)
        fail('Acceptance requires the current approved prototype revision', 'APPROVAL_REQUIRED')
      if (review.deliveryRound !== view.delivery?.round)
        fail('Acceptance must use the current delivery round', 'ACCEPTANCE_INCOMPLETE')
      const areas = new Set(review.reports?.map(report => report.area))
      if (review.artifacts !== undefined || review.reports?.length !== 3 || areas.size !== 3 ||
        new Set(review.reports.map(report => report.memberId)).size !== 3 ||
        new Set(review.reports.map(report => report.taskId)).size !== 3)
        fail('Acceptance requires three distinct passing product, project and architecture reviewers and tasks')
      if (review.reports?.some(report => !assignments.some(row => row.status === 'accepted' &&
        row.request.phase === 'execution' && row.request.workKind === 'acceptance' &&
        row.deliveryRound === review.deliveryRound && row.request.reviewRevision === review.baseRevision &&
        row.request.memberId === report.memberId && row.taskId === report.taskId)))
        fail('Acceptance reports must reference accepted current-round tasks for the approved prototype', 'ACCEPTANCE_INCOMPLETE')
      break
    }
  }
}

/** Serializable root-owned projection checkpoint. */
export interface WorkspaceState {
  inherited: number
  selected: boolean
  assignments: TeamAssignment[]
  safeReservations: string[]
  repairRequired: boolean
  acceptedCapabilities?: { memberId: TeamMemberId; capabilities: MemberCapabilities; sessionId: SessionId }
  received?: { senderId: string; marker: string }
  queued?: { senderId: string; marker: string }
  resumable?: { senderId: string; marker: string; usedRequests: string[] }
  view: TeamWorkspaceView
}

/** Select the delivery marker emitted by a coordinator's dispatch operation. */
const deliveryMarker = (message: UserMessage) => {
  if (message.source.kind !== 'agent-message') return undefined
  const block = message.content.find(
    item => item.type === 'text' && item.text.startsWith(DISPATCH_MARKER_PREFIX) && item.text.length <= 1024,
  )
  return block?.type === 'text' ? { senderId: message.source.senderSessionId, marker: block.text } : undefined
}

/** The authenticated subagent prompt Remote records its request id on human-authored input. */
const browserRequestId = (message: UserMessage): string | undefined => {
  const source = message.source
  return source.kind === 'user' && 'rpcId' in source && typeof source.rpcId === 'string'
    ? source.rpcId
    : undefined
}

/** A new browser request can continue an interrupted assignment once with the original coordinator marker. */
const continuation = (state: WorkspaceState, message: UserMessage) => {
  const id = browserRequestId(message)
  return state.resumable && id && !state.resumable.usedRequests.includes(id)
    ? { id, marker: state.resumable }
    : undefined
}

function apply(state: WorkspaceState, event: SessionEvent): WorkspaceState {
  if (event.seq < state.inherited || state.view.failure !== undefined) return state
  const view = state.view
  try {
    switch (event.type) {
      case 'workspace-team/delivery-workflow': {
        z.strictObject({ version: z.literal(1) }).parse(event.data)
        if (view.delivery) throw new Error('Staged delivery adoption was already recorded')
        return { ...state, view: { ...view, revision: view.revision + 1, delivery: { version: 1, round: 1 } } }
      }
      case 'workspace-team/capabilities': {
        const accepted = schema.capabilitySnapshot.parse(event.data)
        if (accepted.sessionId === undefined) return state
        if (state.acceptedCapabilities && JSON.stringify(state.acceptedCapabilities) !== JSON.stringify(accepted))
          throw new Error('Accepted member resources cannot change within a conversation')
        return { ...state, acceptedCapabilities: { ...accepted, sessionId: accepted.sessionId } }
      }
      case 'turn/start': {
        if (!state.received) return state
        const { received: _previous, ...next } = state
        return next
      }
      case 'turn/end': {
        if (!state.received) return state
        const reason = event.data.reason.kind
        if (
          reason === 'error' ||
          reason === 'interrupted' ||
          reason === 'aborted' ||
          reason === 'max-tokens' ||
          reason === 'blocked'
        ) {
          return {
            ...state,
            resumable: { ...state.received, usedRequests: state.resumable?.usedRequests ?? [] },
          }
        }
        const { resumable: _finished, ...next } = state
        return next
      }
      case 'subagent/catalog': {
        if (event.data.mode !== 'continuable') return state
        const created = view.members.find(member => member.sessionId === event.data.childId)
        if (!created || created.started) return state
        return {
          ...state,
          view: {
            ...view,
            revision: view.revision + 1,
            members: view.members.map(member => (member === created ? { ...member, started: true } : member)),
          },
        }
      }
      case 'team/task':
        return event.data.task.revision === 1 && state.safeReservations.length > 0
          ? { ...state, safeReservations: [] }
          : state
      case 'agent/inbox/spliced': {
        const queued = event.data.inserted
          .map(message => deliveryMarker(message) ?? continuation(state, message)?.marker)
          .findLast(value => value !== undefined)
        return queued ? { ...state, queued: { senderId: queued.senderId, marker: queued.marker } } : state
      }
      case 'user/message': {
        const resume = continuation(state, event.data)
        const received = deliveryMarker(event.data) ?? resume?.marker
        if (!received) return state
        const { queued, resumable: _prior, ...next } = state
        return {
          ...next,
          ...(queued && queued.marker !== received.marker && { queued }),
          received: { senderId: received.senderId, marker: received.marker },
          ...(resume && {
            resumable: { ...resume.marker, usedRequests: [...resume.marker.usedRequests, resume.id] },
          }),
        }
      }
      case 'team/mode': {
        const enabled = state.selected && event.data.enabled
        return enabled === view.enabled
          ? state
          : { ...state, view: { ...view, enabled, revision: view.revision + 1 } }
      }
      case 'workspace-team/configure': {
        const record = schema.roster.parse(event.data)
        const members = record.members.map((member) => {
          const prior = view.members.find(row => row.id === member.id)
          return prior?.sessionId ? { ...prior, ...member } : member
        })
        return {
          ...state,
          selected: record.enabled,
          view: { ...view, revision: view.revision + 1, enabled: record.enabled, members },
        }
      }
      case 'workspace-team/review': {
        const review = schema.review.parse(event.data)
        if (
          review.status === 'pending'
            ? review.revision !== (view.review?.revision ?? 0) + 1
            : view.review?.status !== 'pending' ||
              review.revision !== view.review.revision ||
              !isDeepStrictEqual(
                { ...review, status: undefined, feedback: undefined },
                { ...view.review, status: undefined, feedback: undefined },
              )
        )
          throw new Error('Invalid requirements revision')
        if (review.stage && !view.delivery) throw new Error('Missing staged delivery adoption marker')
        if (review.status === 'pending') validateDeliveryReview(view, review, state.assignments)
        else if (view.delivery && !review.stage) throw new Error('Staged delivery cannot return to legacy decisions')
        let delivery = view.delivery
        if (delivery) {
          if (review.stage === 'architecture') {
            const round = delivery.round + (review.status === 'pending' && delivery.architecture ? 1 : 0)
            delivery = { version: 1, round, ...(review.status === 'approved' && { architecture: review }) }
          } else if (review.stage === 'prototype') {
            const { prototype: _prior, ...baseline } = delivery
            delivery = { ...baseline,
              round: delivery.round + (review.status === 'pending' && delivery.prototype ? 1 : 0),
              ...(review.status === 'approved' && { prototype: review }) }
          } else if (review.stage === 'acceptance' && review.status === 'changes-requested') {
            delivery = { ...delivery, round: delivery.round + 1 }
          }
        }
        const repairRequired = review.stage === 'acceptance' && review.status === 'changes-requested'
          ? true : review.stage !== 'acceptance' && review.status === 'pending' ? false : state.repairRequired
        return { ...state, repairRequired, view: { ...view, revision: view.revision + 1, review, ...(delivery && { delivery }) } }
      }
      case 'workspace-team/assignment': {
        const next = schema.assignment.parse(event.data)
        if (view.delivery && next.request.workKind &&
          (next.status === 'delivering' || next.status === 'accepted' || next.status === 'uncertain') &&
          (!next.deliveryToken || !next.taskId)) throw new Error('Staged task delivery requires its task and delivery token')
        const prior = state.assignments.find(row => row.request.requestId === next.request.requestId)
        if (prior && (!isDeepStrictEqual(prior.request, next.request) || prior.deliveryRound !== next.deliveryRound))
          throw new Error('Assignment identity or delivery round changed')
        if (view.delivery && !prior) {
          if (next.request.phase === 'planning') {
            if (!next.request.planningStage || next.request.workKind || next.deliveryRound !== undefined)
              throw new Error('Staged planning requires a planning stage without execution metadata')
            if (next.request.planningStage === 'prototype' &&
              (!view.delivery.architecture || next.request.reviewRevision !== view.delivery.architecture.revision))
              throw new Error('Prototype planning requires the approved architecture revision')
          } else {
            if (!next.request.workKind || next.request.planningStage || !view.delivery.prototype ||
              next.request.reviewRevision !== view.delivery.prototype.revision || next.deliveryRound === undefined)
              throw new Error('Staged execution requires an approved prototype and a delivery round')
          }
        } else if (!view.delivery && (next.request.planningStage || next.request.workKind || next.deliveryRound !== undefined))
          throw new Error('Missing staged delivery adoption marker')
        const member = view.members.find(candidate => candidate.id === next.request.memberId)
        if (!member || (member.sessionId && member.sessionId !== next.sessionId))
          throw new Error('Invalid assignment member')
        const assignments = [
          ...state.assignments.filter(row => row.request.requestId !== next.request.requestId),
          next,
        ]
        let delivery = view.delivery
        if (delivery && next.request.phase === 'execution' && !prior) {
          if (view.review?.stage === 'acceptance' && view.review.status !== 'changes-requested')
            throw new Error('Final acceptance freezes further execution')
          const repair = next.request.workKind === 'development' && state.assignments.some(row =>
            row.deliveryRound === delivery?.round && row.request.workKind === 'acceptance' &&
            row.request.reviewRevision === next.request.reviewRevision)
          if (next.deliveryRound !== delivery.round + (repair ? 1 : 0))
            throw new Error('Invalid execution delivery round')
          delivery = { ...delivery, round: next.deliveryRound }
        }
        const { recoveryRequestId: _previous, ...config } = member
        const recoverable = assignments.findLast(row => row.request.memberId === member.id &&
          (row.status === 'reserved' || (view.delivery !== undefined && row.status === 'ready') ||
            row.status === 'delivering' || row.status === 'uncertain'))
        const members = view.members.map(row =>
          row === member
            ? {
              ...config,
              sessionId: next.sessionId,
              ...(recoverable && { recoveryRequestId: recoverable.request.requestId }),
            }
            : row,
        )
        const safeReservations = state.safeReservations.filter(id => id !== next.request.requestId)
        if (next.status === 'reserved') safeReservations.push(next.request.requestId)
        return {
          ...state,
          assignments,
          safeReservations,
          view: { ...view, revision: view.revision + 1, members, ...(delivery && { delivery }) },
        }
      }
      default:
        return state
    }
  } catch (error) {
    return { ...state, view: { ...view, failure: String(error) } }
  }
}

/** Session-owned projection. Forks begin with an independent roster. */
export const workspaceProjection = {
  key: 'teamWorkspace',
  stateVersion: 5,
  stateSchema: z.strictObject({
    inherited: z.number().int().nonnegative(),
    selected: z.boolean(),
    assignments: z.array(schema.assignment),
    safeReservations: z.array(z.string()),
    repairRequired: z.boolean(),
    acceptedCapabilities: schema.capabilitySnapshot.required({ sessionId: true }).exactOptional(),
    received: z.strictObject({ senderId: z.string(), marker: z.string() }).exactOptional(),
    queued: z.strictObject({ senderId: z.string(), marker: z.string() }).exactOptional(),
    resumable: z
      .strictObject({ senderId: z.string(), marker: z.string(), usedRequests: z.array(z.string()) })
      .exactOptional(),
    view: schema.view,
  }),
  init: (_header: { readonly id: string }, inherited: SessionLogOffset): WorkspaceState => ({
    inherited,
    selected: false,
    assignments: [],
    safeReservations: [],
    repairRequired: false,
    view: { enabled: false, revision: 0, members: [] },
  }),
  apply,
  wire: { viewSchema: schema.view, view: (state: WorkspaceState) => state.view },
} satisfies ProjectionDefinition<'teamWorkspace', WorkspaceState>
