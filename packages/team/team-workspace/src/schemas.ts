/** Parsers for role-team Remote requests and persisted records. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm/types'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamTaskId } from '@deepseek-ai/dsh-agent-team/types'
import type { TeamWorkflowInstanceId, RequestTeamReview, TeamCompanyProfileSettings, TeamDepartmentId, TeamMemberId, TeamProfileSettings } from './types.ts'
import { memberCapabilitiesSchema } from './capabilities.ts'

const text = z.string().trim().min(1)
const id = text.max(128)
const revision = z.number().int().nonnegative()
const guidance = text.max(16384)
const MAX_WORKFLOW_TEMPLATES = 64
/** Proposal characters exclude mutable decisions, feedback and workspace compare-and-set metadata. */
const withinReviewBudget = (value: Omit<RequestTeamReview, 'expectedRevision'>): boolean => {
  const { content, stage, baseRevision, deliveryRound, artifacts, reports, scope } = value
  return (stage === undefined && scope === undefined) ||
    JSON.stringify({ content, stage, baseRevision, deliveryRound, artifacts, reports, scope }).length <= 65536
}
const member = z.strictObject({
  id: id.transform(brandString<TeamMemberId>),
  name: text.max(200),
  role: text.max(200),
  instructions: guidance,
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
const dimensions = { width: z.number().int().positive(), height: z.number().int().positive() }
/** Immutable normalized raster image reference used for manager and employee avatars. */
export const avatarImageRef = z.strictObject({
  attachmentId: z.string().regex(/^sha256:[a-f0-9]{64}$/u).transform(brandString<AttachmentId>),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  bytes: z.number().int().positive(), ...dimensions,
  name: z.string().exactOptional(), originalDimensions: z.strictObject(dimensions).exactOptional(),
})
const manager = z.strictObject({
  name: text.max(200).exactOptional(), instructions: guidance.exactOptional(), avatar: avatarImageRef.exactOptional(),
})
const department = z.strictObject({
  id: id.transform(brandString<TeamDepartmentId>),
  name: text.max(200),
  responsibilities: guidance,
  leaderMemberId: member.shape.id.exactOptional(),
})
const employee = member.extend({ avatar: avatarImageRef.exactOptional(), departmentId: department.shape.id.exactOptional() })
const departmentList = z.array(department)
  .refine(rows => rows.length === new Set(rows.map(row => row.id)).size, 'Duplicate department identity')
const validDepartmentReferences = ({ departments, members }: Pick<TeamProfileSettings, 'departments' | 'members'>): boolean => {
  const ids = new Set(departments?.map(row => row.id))
  const byId = new Map(members.map(row => [row.id, row]))
  if (departments?.some(row => row.leaderMemberId !== undefined &&
    (byId.get(row.leaderMemberId)?.departmentId !== row.id || byId.get(row.leaderMemberId)?.enabled === false))) return false
  return members.every(row => row.departmentId === undefined || ids.has(row.departmentId))
}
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
const organizationFields = {
  enabled: z.boolean(),
  departments: departmentList,
  members: z.array(employee).max(128)
    .refine(rows => rows.length === new Set(rows.map(row => row.id)).size, 'Duplicate member identity'),
}
const invalidDepartmentReference = { message: 'Employees must reference a configured department', path: ['members'] }
/** Persisted full organization selection, including explicitly empty departments. */
export const organization = z.strictObject(organizationFields).refine(validDepartmentReferences, invalidDepartmentReference)
const instanceId = z.uuid().transform(brandString<TeamWorkflowInstanceId>)
const processId = z.string().regex(/^[a-zA-Z_][a-zA-Z_0-9.-]{0,127}$/u)
const fact = z.union([z.string().max(16384), z.number(), z.boolean()])
/** Canonical BPMN activity properties stored as JSON documentation. */
export const nodeMetadata = z.strictObject({
  reviewRequired: z.boolean().exactOptional(),
  departmentId: department.shape.id.exactOptional(), responsibilities: text.max(16384).exactOptional(),
  writeScopes: z.array(text.max(512)).max(64).exactOptional(),
  deliverables: z.array(text.max(2000)).max(64).exactOptional(), completionCriteria: text.max(16384).exactOptional(),
})
/** Named equality comparison on immutable facts for this attempt. */
export const predicate = z.strictObject({ field: processId, equals: fact })
/** Bounded directed process accepted by the runtime. */
export const graph = z.strictObject({
  nodes: z.array(nodeMetadata.extend({
    id: processId, name: text.max(200),
    kind: z.enum(['start', 'end', 'agent', 'approval', 'exclusive', 'parallelSplit', 'parallelJoin']),
  }).refine(node => node.reviewRequired !== true || node.kind === 'agent', 'Only an agent task may require result review')).min(2).max(128),
  edges: z.array(z.strictObject({ id: processId, from: processId, to: processId, condition: predicate.exactOptional() })).max(256),
})
/** Bounded, versioned BPMN document. */
export const template = z.strictObject({ id, version: revision.min(1), name: text.max(200), xml: text.max(524288) })
const templates = z.array(template).max(MAX_WORKFLOW_TEMPLATES).refine(rows => new Set(rows.map(row => row.id)).size === rows.length)
const facts = z.record(processId, fact).refine(value => Object.keys(value).length <= 128)
/** The exact version of the proposed process and current activity states. */
export const processInstance = z.strictObject({
  id: instanceId, template, graph, attempt: revision.min(1), status: z.enum(['proposed', 'running', 'returned', 'completed']),
  reviewRevision: revision.min(1).exactOptional(), data: facts, nodes: z.array(z.strictObject({
    assignmentAttempt: revision.min(1).exactOptional(),
    reviewTasks: z.array(z.strictObject({ taskId, revision: revision.min(1) })).min(1)
      .refine(rows => new Set(rows.map(row => row.taskId)).size === rows.length).exactOptional(),
    nodeId: processId, selectedEdgeId: processId.exactOptional(), status: z.enum(['waiting', 'ready', 'completed', 'skipped']), evidence: text.max(65536).exactOptional(),
  })).max(128),
}).refine(instance => instance.nodes.length === instance.graph.nodes.length &&
  instance.nodes.every((node,index) => node.nodeId === instance.graph.nodes[index]?.id &&
    (node.status !== 'completed' || instance.graph.nodes[index].kind !== 'agent' || !!node.evidence) &&
    (node.assignmentAttempt === undefined || (node.assignmentAttempt < instance.attempt &&
      instance.graph.nodes[index].kind === 'agent' && (node.status === 'ready' || node.status === 'completed'))) &&
    (!node.reviewTasks || (!!node.evidence && !!instance.graph.nodes[index].reviewRequired &&
      (node.status === 'ready' || node.status === 'completed'))) &&
    (node.status !== 'completed' || !instance.graph.nodes[index].reviewRequired || !!node.reviewTasks) &&
    (!node.selectedEdgeId || instance.graph.edges.some(edge => edge.id === node.selectedEdgeId && edge.from === node.nodeId))) &&
  (instance.status !== 'completed' || instance.nodes.some((node,index) =>
    instance.graph.nodes[index]?.kind === 'end' && node.status === 'completed')), 'Invalid process activity states')
/** Complete evidence-backed decision retained before publishing a visible process transition. */
export const preparedWorkflow = z.strictObject({
  baseRevision: revision,
  target: processInstance,
  tasks: z.array(z.strictObject({ taskId, sessionId, revision: revision.min(1) }))
    .refine(rows => new Set(rows.map(row => row.taskId)).size === rows.length, 'Duplicate prepared task'),
})
/** A proposal from the canvas or the manager. */
export const proposeWorkflow = z.union([z.strictObject({ expectedRevision: revision, template }),
  z.strictObject({ expectedRevision: revision, ...template.omit({ xml: true }).shape, graph })])
/** Human confirmation of a displayed process version. */
export const startWorkflow = z.strictObject({ expectedRevision: revision, instanceId })
/** User retirement of an accepted task from an earlier workflow attempt. */
export const retireWorkflowTask = startWorkflow.extend({ attempt: revision.min(1), taskId, taskRevision: revision.min(1) })
/** Recorded facts for an exact attempt. */
export const advanceWorkflow = startWorkflow.extend({ attempt: revision.min(1), data: facts.exactOptional() })
/** Human approval or return to a prior activity. */
export const decideNode = startWorkflow.extend({
  attempt: revision.min(1), nodeId: processId,
  decision: z.enum(['approve', 'return']), reworkNodeId: processId.exactOptional(), feedback: text.max(16384).exactOptional(),
})
const profileFields = {
  ...organizationFields, manager: manager.exactOptional(),
  templates: templates.exactOptional(), departments: departmentList.exactOptional(),
}
/** Profile defaults before disabled employees are filtered out. */
export const profileSettings = z.strictObject(profileFields).refine(validDepartmentReferences, invalidDepartmentReference)
const companyPolicy = z.strictObject({
  instructions: guidance.exactOptional(),
  knowledge: guidance.exactOptional(),
})
const departmentProfile = companyPolicy.extend({
  departmentId: department.shape.id,
  acceptanceCriteria: guidance.exactOptional(),
  capabilities: memberCapabilitiesSchema.exactOptional(),
  workflows: z.array(z.strictObject({ templateId: template.shape.id, version: template.shape.version })).max(MAX_WORKFLOW_TEMPLATES)
    .refine(rows => new Set(rows.map(row => row.templateId)).size === rows.length, 'Duplicate department workflow reference')
    .exactOptional(),
})
const authorProfileFields = {
  ...profileFields,
  company: companyPolicy.exactOptional(),
  departmentProfiles: z.array(departmentProfile)
    .refine(rows => new Set(rows.map(row => row.departmentId)).size === rows.length, 'Duplicate department profile identity')
    .exactOptional(),
}
const checkDepartmentProfileReferences = (input: TeamCompanyProfileSettings, ctx: z.RefinementCtx): void => {
  if (!input.departmentProfiles?.length) return
  const departmentIds = new Set(input.departments?.map(row => row.id))
  const templateVersions = new Map(input.templates?.map(row => [row.id, row.version]))
  for (const [index, profile] of input.departmentProfiles.entries()) {
    if (!departmentIds.has(profile.departmentId)) ctx.addIssue({
      code: 'custom', path: ['departmentProfiles', index, 'departmentId'], message: 'Profile must reference a configured department',
    })
    for (const [workflow, reference] of (profile.workflows ?? []).entries()) {
      if (templateVersions.get(reference.templateId) !== reference.version) ctx.addIssue({
        code: 'custom', path: ['departmentProfiles', index, 'workflows', workflow],
        message: 'Department workflow must reference an exact configured template version',
      })
    }
  }
}
/** Author configuration with department profiles and exact workflow references. */
export const companyProfileSettings = z.strictObject(authorProfileFields)
  .refine(validDepartmentReferences, invalidDepartmentReference)
  .superRefine(checkDepartmentProfileReferences)
/** User configuration command with optional company and department profiles. */
export const configureRequest = z.strictObject({ ...authorProfileFields, expectedRevision: revision })
  .refine(validDepartmentReferences, invalidDepartmentReference)
  .superRefine(checkDepartmentProfileReferences)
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
const reviewDecisionFields = {
  revision: revision.min(1),
  status: z.enum(['approved', 'pending', 'changes-requested']),
  feedback: text.max(16384).exactOptional(),
}
const deliverableFields = {
  content: reviewFields.content,
  stage: z.literal('architecture').exactOptional(),
  scope: z.strictObject({ label: text.max(200), reason: text.max(16384) }),
  artifacts: z.array(z.strictObject({
    kind: id,
    memberId: member.shape.id,
    title: text.max(200),
    html: text.max(65536),
  })).refine(rows => rows.length === new Set(rows.map(row => row.kind)).size, 'Duplicate deliverable kind').exactOptional(),
}
const oversizedReview = 'Review proposal exceeds 65536 characters'
/** Stored requirements proposal and exact human decision, with an aggregate staged payload budget. */
export const review = z.strictObject({ ...reviewFields, ...reviewDecisionFields }).refine(withinReviewBudget, oversizedReview)
/** Stored scope and complete deliverables for a proposal and its exact decision. */
export const deliverableReview = z.strictObject({ ...deliverableFields, ...reviewDecisionFields })
  .refine(withinReviewBudget, oversizedReview)
const reviewView = z.union([deliverableReview, review])
const workflowChange = z.strictObject({ instanceId, attempt: revision.min(1) }).exactOptional()
/** Coordinator proposal command; changing accepted workflow scope requires a scoped reason. */
export const reviewRequest = z.union([
  z.strictObject({ expectedRevision: revision, workflowChange, ...deliverableFields }).refine(withinReviewBudget, oversizedReview),
  z.strictObject({ expectedRevision: revision, workflowChange, ...reviewFields }).refine(withinReviewBudget, oversizedReview),
]).refine(value => value.workflowChange === undefined || 'scope' in value, 'Workflow scope changes require scope and its reason')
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
  handoverFromTaskId: taskId.exactOptional(),
  parentTaskId: taskId.exactOptional(),
  workflow: z.strictObject({ instanceId, nodeId:processId, attempt:revision.min(1) }).exactOptional(),
  blockedBy: z.array(taskId).exactOptional(),
  writeScopes: z.array(text).exactOptional(),
})
/** Durable dispatch transaction. */
export const assignment = z.strictObject({
  delegatedBy: sessionId.exactOptional(),
  request: dispatchRequest,
  deliveryToken: z.uuid().exactOptional(),
  deliveryRound: revision.min(1).exactOptional(),
  sessionId,
  status: z.enum(['reserved', 'ready', 'delivering', 'accepted', 'uncertain', 'released']),
  taskId: taskId.exactOptional(),
  error: z.string().exactOptional(),
})
/** Durable roster and decisions omit private dispatch receipts. */
export const stateView = z.strictObject({
  enabled: z.boolean(),
  revision,
  members: z.array(
    employee.extend({
      sessionId: sessionId.exactOptional(),
      started: z.boolean().exactOptional(),
      recoveryRequestId: id.exactOptional(),
    }),
  ),
  departments: departmentList.exactOptional(),
  manager: manager.exactOptional(), templates: templates.exactOptional(), workflow: processInstance.exactOptional(),
  review: reviewView.exactOptional(),
  delivery: z.strictObject({
    version: z.literal(1),
    round: revision.min(1),
    architecture: reviewView.exactOptional(),
    prototype: review.exactOptional(),
  }).refine(value =>
    (value.architecture === undefined || (value.architecture.stage === 'architecture' && value.architecture.status === 'approved')) &&
    (value.prototype === undefined || (value.prototype.stage === 'prototype' && value.prototype.status === 'approved' &&
      value.architecture !== undefined && value.prototype.baseRevision === value.architecture.revision)),
  'Delivery baselines must be approved architecture and its corresponding approved prototype').exactOptional(),
  failure: z.string().exactOptional(),
}).refine(validDepartmentReferences, invalidDepartmentReference)
/** Browser projection adds only accepted task associations for the current workflow. */
export const view = stateView.safeExtend({
  workflowAssignments: z.array(z.strictObject({
    memberId: id.transform(brandString<TeamMemberId>), sessionId, taskId,
    parentTaskId: taskId.exactOptional(), attempt: revision.min(1),
  })).exactOptional(),
})
/** Exclusive per-source pagination offsets. */
export const historyRequest = z.strictObject({
  before: z.record(z.string(), revision).exactOptional(),
  after: z.record(z.string(), revision).exactOptional(),
})
