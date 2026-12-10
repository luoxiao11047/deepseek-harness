/** User configuration, requirements decisions, and bounded activity for a role team. */
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { ModelSelection } from '@deepseek-ai/dsh-agent/types'
import type { TeamTaskId } from '@deepseek-ai/dsh-agent-team/types'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MemberCapabilities } from './capabilities.ts'

/** Stable user-assigned roster identity within one root Session. */
export type TeamMemberId = Branded<'TeamMemberId'>

/** Member instructions and initial model selection. */
export interface TeamMemberConfig {
  id: TeamMemberId
  name: string
  role: string
  instructions: string
  model: ModelSelection
  description?: string
  /** Missing on legacy members means enabled. */
  enabled?: boolean
  capabilities?: MemberCapabilities
}

/** Stable user-assigned department identity within one company. */
export type TeamDepartmentId = Branded<'TeamDepartmentId'>

/** Named department and its responsibilities for planning and dispatch. */
export interface TeamDepartmentConfig {
  id: TeamDepartmentId
  name: string
  responsibilities: string
  leaderMemberId?: TeamMemberId
}

/** Employee configuration with optional membership in one department. */
export interface TeamEmployeeConfig extends TeamMemberConfig {
  avatar?: ImageAttachmentRef
  departmentId?: TeamDepartmentId
}

/** Manager identity and guidance snapshotted for a root Session. */
export interface TeamManagerConfig {
  name?: string
  instructions?: string
  avatar?: ImageAttachmentRef
}

/** Named version of a BPMN 2.0 process. */
export interface TeamWorkflowTemplate {
  id: string
  version: number
  name: string
  xml: string
}

/** One activity, event or gateway in an approved process. */
export interface TeamWorkflowNode {
  id: string
  name: string
  kind: 'start' | 'end' | 'agent' | 'approval' | 'exclusive' | 'parallelSplit' | 'parallelJoin'
  departmentId?: TeamDepartmentId
  responsibilities?: string
  deliverables?: string[]
  writeScopes?: string[]
  completionCriteria?: string
  /** Ask the user to confirm the completed agent task before routing its outgoing flow. */
  reviewRequired?: boolean
}

/** Supported BPMN routing and process metadata. */
export interface TeamWorkflowGraph {
  nodes: TeamWorkflowNode[]
  edges: { id: string; from: string; to: string; condition?: { field: string; equals: string | number | boolean } }[]
}

/** Activity status in the current instance attempt. */
export interface TeamWorkflowNodeState {
  nodeId: string
  status: 'waiting' | 'ready' | 'completed' | 'skipped'
  /** Earlier attempt that already assigned this activity before a parallel branch returned. */
  assignmentAttempt?: number
  selectedEdgeId?: string
  evidence?: string
  /** Completed task revisions shown with the work result for a user decision. */
  reviewTasks?: { taskId: TeamTaskId; revision: number }[]
}

/** Root-owned identity of a proposed and subsequently accepted process instance. */
export type TeamWorkflowInstanceId = Branded<'TeamWorkflowInstanceId'>

/** Accepted version and persistent node progress. */
export interface TeamWorkflowInstance {
  id: TeamWorkflowInstanceId
  template: TeamWorkflowTemplate
  graph: TeamWorkflowGraph
  status: 'proposed' | 'running' | 'returned' | 'completed'
  attempt: number
  nodes: TeamWorkflowNodeState[]
  reviewRevision?: number
  data: Record<string, string | number | boolean>
}

/** Evidence-backed progress awaiting publication against the same running instance and attempt. */
export interface TeamWorkflowPreparation {
  /** Visible workspace revision from which the target was calculated. */
  baseRevision: number
  /** Complete recoverable decision, including the originating instance ID and attempt. */
  target: TeamWorkflowInstance
  /** Completed board tasks, their accepted owners, and the versions checked for this decision. */
  tasks: { taskId: TeamTaskId; sessionId: SessionId; revision: number }[]
}

/** Select a user-authored BPMN process or submit a generated graph. */
export type ProposeTeamWorkflow = { expectedRevision: number } & (
  { template: TeamWorkflowTemplate } | { id: string; version: number; name: string; graph: TeamWorkflowGraph }
)

/** Approve the displayed plan or explicitly resume a returned attempt. */
export interface StartTeamWorkflow {
  expectedRevision: number
  instanceId: TeamWorkflowInstanceId
}

/** Record a real user's decision on a ready approval activity. */
export interface DecideTeamWorkflowNode extends StartTeamWorkflow {
  attempt: number
  nodeId: string
  decision: 'approve' | 'return'
  feedback?: string
  reworkNodeId?: string
}

/** Record named facts and advance activities with completed evidence. */
export interface AdvanceTeamWorkflow extends StartTeamWorkflow {
  attempt: number
  data?: Record<string, string | number | boolean>
}

/** Atomic profile configuration applied to new root Sessions. */
export interface TeamProfileSettings {
  enabled: boolean
  members: TeamEmployeeConfig[]
  departments?: TeamDepartmentConfig[]
  manager?: TeamManagerConfig
  templates?: TeamWorkflowTemplate[]
}

/** Shared instructions and reference guidance for the manager and employees. */
export interface TeamCompanyPolicy {
  instructions?: string
  knowledge?: string
}

/** Guidance, private resources and process references for one configured department. */
export interface TeamDepartmentProfile {
  departmentId: TeamDepartmentId
  instructions?: string
  knowledge?: string
  acceptanceCriteria?: string
  capabilities?: MemberCapabilities
  workflows?: { templateId: string; version: number }[]
}

/** Global profile inputs resolved before they are applied to a root Session. */
export interface TeamCompanyProfileSettings extends TeamProfileSettings {
  company?: TeamCompanyPolicy
  departmentProfiles?: TeamDepartmentProfile[]
}

/** A roster member and the continuable Session allocated on first assignment. */
export interface TeamWorkspaceMember extends TeamEmployeeConfig {
  sessionId?: SessionId
  /** The parent catalog confirms creation of this member's continuable Session. */
  started?: boolean
  /** Dispatch checkpoint that a human may retire after inspecting the member's work. */
  recoveryRequestId?: string
}

/** A serialized diagram or prototype rendered by the document preview owner. */
export interface TeamReviewArtifact {
  kind: 'product-architecture' | 'project-architecture' | 'technical-architecture' | 'prototype'
  memberId: TeamMemberId
  title: string
  html: string
}

/** Passing internal acceptance tied to one completed current-round task. */
export interface TeamAcceptanceReport {
  area: 'product' | 'project' | 'architecture'
  memberId: TeamMemberId
  taskId: TeamTaskId
  result: 'passed'
  content: string
}

/** User decision on the exact displayed proposal. */
export interface TeamReview {
  revision: number
  content: string
  status: 'pending' | 'approved' | 'changes-requested'
  feedback?: string
  stage?: 'architecture' | 'prototype' | 'acceptance'
  baseRevision?: number
  artifacts?: TeamReviewArtifact[]
  reports?: TeamAcceptanceReport[]
  deliveryRound?: number
}

/** User-facing scope and reason presented with a deliverable review. */
export interface TeamReviewScope {
  label: string
  reason: string
}

/** A titled, static HTML deliverable identified by a stable kind within its review. */
export interface TeamDeliverableArtifact {
  kind: string
  memberId: TeamMemberId
  title: string
  html: string
}

/** Scoped deliverables for general work or the architecture stage of software delivery. */
export interface TeamDeliverableReview {
  revision: number
  content: string
  status: 'pending' | 'approved' | 'changes-requested'
  feedback?: string
  stage?: 'architecture'
  scope: TeamReviewScope
  artifacts?: TeamDeliverableArtifact[]
}

/** Current or approved review, including historical proposals without a recorded scope. */
export type TeamReviewView = (TeamReview & { scope?: never })
  | (TeamDeliverableReview & { baseRevision?: never; deliveryRound?: never; reports?: never })

/** Current roster and review published on the root Session. */
export interface TeamWorkspaceView {
  enabled: boolean
  revision: number
  members: TeamWorkspaceMember[]
  departments?: TeamDepartmentConfig[]
  manager?: TeamManagerConfig
  templates?: TeamWorkflowTemplate[]
  workflow?: TeamWorkflowInstance
  /** Accepted assignments of the current workflow; task status and revision belong to the task projection. */
  workflowAssignments?: TeamWorkflowAssignment[]
  review?: TeamReviewView
  /** Irreversible staged workflow and its currently approved baselines. */
  delivery?: { version: 1; round: number; architecture?: TeamReviewView; prototype?: TeamReview }
  failure?: string
}

/** Accepted member task associated with the current workflow instance. */
export interface TeamWorkflowAssignment {
  memberId: TeamMemberId
  sessionId: SessionId
  taskId: TeamTaskId
  parentTaskId?: TeamTaskId
  /** Attempt that authorized the original assignment, which can precede the displayed returned attempt. */
  attempt: number
}

/** User retirement of one inspected task from a returned workflow's earlier attempt. */
export interface RetireTeamWorkflowTask extends StartTeamWorkflow {
  attempt: number
  taskId: TeamTaskId
  taskRevision: number
}

/** Atomic roster replacement. Started members retain their identity and instructions. */
export interface ConfigureTeamRequest extends TeamCompanyProfileSettings {
  expectedRevision: number
}
/** Proposal submitted for human review. */
export interface RequestTeamReview {
  expectedRevision: number
  content: string
  stage?: 'architecture' | 'prototype' | 'acceptance'
  scope?: TeamReviewScope
  /** Request-only declaration of changed accepted scope; requires scope.reason and the current running or returned attempt. */
  workflowChange?: { instanceId: TeamWorkflowInstanceId; attempt: number }
  baseRevision?: number
  artifacts?: TeamDeliverableArtifact[]
  reports?: TeamAcceptanceReport[]
  deliveryRound?: number
}
/** User decision with both proposal and workspace revisions. */
export interface DecideTeamReview {
  expectedRevision: number
  reviewRevision: number
  decision: 'approve' | 'request_changes'
  feedback?: string
}
/** Human acknowledgement that the indicated dispatch must never be replayed. */
export interface ReleaseTeamAssignment {
  expectedRevision: number
  requestId: string
}
/** Idempotent assignment for one manually configured member. */
export interface DispatchTeamRequest {
  memberId: TeamMemberId
  requestId: string
  phase: 'planning' | 'execution'
  planningStage?: 'architecture' | 'prototype'
  workKind?: 'development' | 'acceptance'
  reviewRevision?: number
  subject: string
  description: string
  handoverFromTaskId?: TeamTaskId
  parentTaskId?: TeamTaskId
  workflow?: { instanceId: TeamWorkflowInstanceId; nodeId: string; attempt: number }
  blockedBy?: TeamTaskId[]
  writeScopes?: string[]
}
/** Receipt for an accepted assignment. */
export interface TeamDispatchReceipt {
  requestId: string
  memberId: TeamMemberId
  sessionId: SessionId
  taskId: TeamTaskId
}
/** Per-source exclusive offsets. Missing offsets select the source head or beginning. */
export interface TeamHistoryRequest {
  before?: Record<string, number>
  after?: Record<string, number>
}
/** Summary linking to one real participant event. */
export interface TeamActivityEntry {
  sourceSessionId: SessionId
  seq: number
  time: number
  kind: 'message' | 'task' | 'execution' | 'review' | 'assignment' | 'organization'
  executionState?: 'running' | 'completed' | 'interrupted' | 'failed'
  phase?: 'planning' | 'execution'
  text: string
  parentTaskId?: TeamTaskId
  senderSessionId?: SessionId
  recipientSessionId?: SessionId
}
/** Newest-first entries; before resumes older data and heads checkpoints new arrivals. */
export interface TeamHistoryPage {
  entries: TeamActivityEntry[]
  before: Record<string, number>
  heads: Record<string, number>
  hasMore: boolean
}

/** Progress saved before each operation that may publish work in another service. */
export interface TeamAssignment {
  delegatedBy?: SessionId
  request: DispatchTeamRequest
  /** Unique marker that must enter the child model context before execution tools become available. */
  deliveryToken?: string
  /** Server-owned acceptance round; callers cannot choose this value. */
  deliveryRound?: number
  sessionId: SessionId
  status: 'reserved' | 'ready' | 'delivering' | 'accepted' | 'uncertain' | 'released'
  taskId?: TeamTaskId
  error?: string
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** User retirement may have appended a tombstone whose durability could not be confirmed. */
    TEAM_TASK_PERSISTENCE_UNCONFIRMED: { readonly taskId: TeamTaskId }
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Required, irreversible adoption of staged architecture, prototype and acceptance decisions. */
    'workspace-team/delivery-workflow': { version: 1 }
    /** Required marker and unexpanded resource snapshot for private member capability recovery. */
    'workspace-team/capabilities': { memberId: TeamMemberId; capabilities: MemberCapabilities; sessionId?: SessionId }
    /** User-selected role-team mode and complete manual roster on the coordinator Session. */
    'workspace-team/configure': { enabled: boolean; members: TeamMemberConfig[] }
    /** Full accepted company organization for this root Session. */
    'workspace-team/management': TeamProfileSettings
    /** Exact process version, approval and activity progress for this root. */
    'workspace-team/process': TeamWorkflowInstance
    /** Required, private decision checkpoint written before its visible process transition. */
    'workspace-team/process-prepared': TeamWorkflowPreparation
    /** Accepted company directory before management settings were introduced. */
    'workspace-team/organization': { enabled: boolean; members: TeamEmployeeConfig[]; departments: TeamDepartmentConfig[] }
    /** Exact requirements text and revision with its pending state or human decision. */
    'workspace-team/review': TeamReview
    /** Required scoped deliverable proposal or its exact human decision. */
    'workspace-team/deliverable-review': TeamDeliverableReview
    /** Assignment checkpoint linking a request identity to its reserved child Session and shared task. */
    'workspace-team/assignment': TeamAssignment
  }
}
declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** The root's manually configured members and latest revisioned requirements decision. */
    teamWorkspace: TeamWorkspaceView
  }
}
