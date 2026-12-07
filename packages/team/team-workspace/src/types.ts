/** User configuration, requirements decisions, and bounded activity for a role team. */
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

/** A roster member and the continuable Session allocated on first assignment. */
export interface TeamWorkspaceMember extends TeamMemberConfig {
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

/** Current roster and review published on the root Session. */
export interface TeamWorkspaceView {
  enabled: boolean
  revision: number
  members: TeamWorkspaceMember[]
  review?: TeamReview
  /** Irreversible staged workflow and its currently approved baselines. */
  delivery?: { version: 1; round: number; architecture?: TeamReview; prototype?: TeamReview }
  failure?: string
}

/** Atomic roster replacement. Started members retain their identity and instructions. */
export interface ConfigureTeamRequest {
  expectedRevision: number
  enabled: boolean
  members: TeamMemberConfig[]
}
/** Proposal submitted for human review. */
export interface RequestTeamReview {
  expectedRevision: number
  content: string
  stage?: 'architecture' | 'prototype' | 'acceptance'
  baseRevision?: number
  artifacts?: TeamReviewArtifact[]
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
  kind: 'message' | 'task' | 'execution' | 'review' | 'assignment'
  executionState?: 'running' | 'completed' | 'interrupted' | 'failed'
  phase?: 'planning' | 'execution'
  text: string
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

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Required, irreversible adoption of staged architecture, prototype and acceptance decisions. */
    'workspace-team/delivery-workflow': { version: 1 }
    /** Required marker and unexpanded resource snapshot for private member capability recovery. */
    'workspace-team/capabilities': { memberId: TeamMemberId; capabilities: MemberCapabilities; sessionId?: SessionId }
    /** User-selected role-team mode and complete manual roster on the coordinator Session. */
    'workspace-team/configure': { enabled: boolean; members: TeamMemberConfig[] }
    /** Exact requirements text and revision with its pending state or human decision. */
    'workspace-team/review': TeamReview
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
