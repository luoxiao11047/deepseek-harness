/** Parsers for role-team Remote requests and persisted records. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamTaskId } from '@deepseek-ai/dsh-agent-team/types'
import type { RequestTeamReview, TeamMemberId } from './types.ts'
import { memberCapabilitiesSchema } from './capabilities.ts'

const text = z.string().trim().min(1)
const id = text.max(128)
const revision = z.number().int().nonnegative()
/** Proposal characters exclude mutable decisions, feedback and workspace compare-and-set metadata. */
const withinReviewBudget = (value: Omit<RequestTeamReview, 'expectedRevision'>): boolean => {
  const { content, stage, baseRevision, deliveryRound, artifacts, reports } = value
  return stage === undefined || JSON.stringify({ content, stage, baseRevision, deliveryRound, artifacts, reports }).length <= 65536
}
const member = z.strictObject({
  id: id.transform(brandString<TeamMemberId>),
  name: text.max(200),
  role: text.max(200),
  instructions: text.max(16384),
  description: z.string().max(16384).exactOptional(),
  enabled: z.boolean().exactOptional(),
  capabilities: memberCapabilitiesSchema.exactOptional(),
  model: z.strictObject({
    provider: text,
    model: text,
    reasoningEffort: text.transform(brandString<ReasoningEffortId>).exactOptional(),
    contextBudget: z.strictObject({ contextWindow: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).exactOptional(),
  }),
})
const sessionId = id.transform(brandString<SessionId>)
const taskId = id.transform(brandString<TeamTaskId>)
/** Required compatibility marker and accepted private resource definitions. */
export const capabilitySnapshot = z.strictObject({
  memberId: member.shape.id,
  capabilities: memberCapabilitiesSchema,
  sessionId: sessionId.exactOptional(),
})
/** Duplicate role names are legal; roster identities are unique. */
export const memberList = z
  .array(member)
  .max(128)
  .refine(rows => rows.length === new Set(rows.map(row => row.id)).size, 'Duplicate member identity')
/** Persisted roster selection. */
export const roster = z.strictObject({ enabled: z.boolean(), members: memberList })
/** User configuration command. */
export const configureRequest = roster.extend({ expectedRevision: revision })
/** Serialized proposal fields shared by requests and durable review decisions. */
const acceptanceResultFields = {
  area: z.enum(['product', 'project', 'architecture']),
  taskId,
  result: z.literal('passed'),
  content: text.max(65536),
}
/** Exact JSON object a member must emit in its acceptance task's assistant text. */
export const authoredAcceptanceResult = z.strictObject({ ...acceptanceResultFields, result: z.enum(['passed', 'failed']) })

const reviewFields = {
  content: text.max(65536),
  stage: z.enum(['architecture', 'prototype', 'acceptance']).exactOptional(),
  baseRevision: revision.min(1).exactOptional(),
  deliveryRound: revision.min(1).exactOptional(),
  artifacts: z.array(z.strictObject({
    kind: z.enum(['product-architecture', 'project-architecture', 'technical-architecture', 'prototype']),
    memberId: member.shape.id,
    title: text.max(200),
    html: text.max(65536),
  })).max(3).exactOptional(),
  reports: z.array(z.strictObject({
    ...acceptanceResultFields,
    memberId: member.shape.id,
  })).max(3).exactOptional(),
}
/** Stored requirements proposal and exact human decision, with an aggregate staged payload budget. */
export const review = z.strictObject({
  ...reviewFields,
  revision: revision.min(1),
  status: z.enum(['approved', 'pending', 'changes-requested']),
  feedback: text.max(16384).exactOptional(),
}).refine(withinReviewBudget, 'Review proposal exceeds 65536 characters')
/** Coordinator proposal command. */
export const reviewRequest = z.strictObject({ expectedRevision: revision, ...reviewFields })
  .refine(withinReviewBudget, 'Review proposal exceeds 65536 characters')
/** User decision command. */
export const decisionRequest = z.strictObject({
  expectedRevision: revision,
  reviewRevision: revision,
  decision: z.enum(['approve', 'request_changes']),
  feedback: review.shape.feedback,
})
/** Human recovery command for a single displayed dispatch checkpoint. */
export const releaseRequest = z.strictObject({ expectedRevision: revision, requestId: id })
/** Coordinator assignment command. */
export const dispatchRequest = z.strictObject({
  requestId: id,
  memberId: member.shape.id,
  subject: text.max(200),
  description: text.max(16384),
  phase: z.enum(['planning', 'execution']),
  planningStage: z.enum(['architecture', 'prototype']).exactOptional(),
  workKind: z.enum(['development', 'acceptance']).exactOptional(),
  reviewRevision: revision.exactOptional(),
  blockedBy: z.array(taskId).exactOptional(),
  writeScopes: z.array(text).exactOptional(),
})
/** Durable dispatch transaction. */
export const assignment = z.strictObject({
  request: dispatchRequest,
  deliveryToken: z.uuid().exactOptional(),
  deliveryRound: revision.min(1).exactOptional(),
  sessionId,
  status: z.enum(['reserved', 'ready', 'delivering', 'accepted', 'uncertain', 'released']),
  taskId: taskId.exactOptional(),
  error: z.string().exactOptional(),
})
/** Browser projection omits private dispatch receipts. */
export const view = z.strictObject({
  enabled: z.boolean(),
  revision,
  members: z.array(
    member.extend({
      sessionId: sessionId.exactOptional(),
      started: z.boolean().exactOptional(),
      recoveryRequestId: id.exactOptional(),
    }),
  ),
  review: review.exactOptional(),
  delivery: z.strictObject({
    version: z.literal(1),
    round: revision.min(1),
    architecture: review.exactOptional(),
    prototype: review.exactOptional(),
  }).refine(value =>
    (value.architecture === undefined || (value.architecture.stage === 'architecture' && value.architecture.status === 'approved')) &&
    (value.prototype === undefined || (value.prototype.stage === 'prototype' && value.prototype.status === 'approved' &&
      value.architecture !== undefined && value.prototype.baseRevision === value.architecture.revision)),
  'Delivery baselines must be approved architecture and its corresponding approved prototype').exactOptional(),
  failure: z.string().exactOptional(),
})
/** Exclusive per-source pagination offsets. */
export const historyRequest = z.strictObject({
  before: z.record(z.string(), revision).exactOptional(),
  after: z.record(z.string(), revision).exactOptional(),
})
