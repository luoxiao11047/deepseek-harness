/** Source-Session resource ownership for the workflow sidebar. */
import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** Workflow progress and settled delivery records shown beside another Session. */
    teamWorkflow: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    /** Owned reference to the workflow's source Session. */
    'team-workflow': SessionReference
  }
}

/** Workflow sidebar implementation identity. */
export const WORKFLOW_SIDEBAR_ID = '@deepseek-ai/dsh-client-ui-team-workspace/workflow'

/** Canonical workflow resource prefix. */
export const WORKFLOW_ADDRESS_PREFIX = 'dsh-resource://team-workflow/session/'

/**
 * Address the live workflow and retained review records of one source Session.
 * @param sessionId - Source root Session, independent of the sidebar host.
 * @returns stable resource address.
 */
export const workflowAddress = (sessionId: SessionId): string => `${WORKFLOW_ADDRESS_PREFIX}${encodeURIComponent(sessionId)}`

/**
 * Read the source root Session from a canonical workflow address.
 * @param address - Sidebar resource address.
 * @returns source Session or undefined for an unrelated or malformed address.
 */
export const parseWorkflowAddress = (address: string): SessionId | undefined => {
  if (!address.startsWith(WORKFLOW_ADDRESS_PREFIX)) return undefined
  const encoded = address.slice(WORKFLOW_ADDRESS_PREFIX.length)
  try {
    const sessionId = decodeURIComponent(encoded) as SessionId
    return sessionId !== '' && workflowAddress(sessionId) === address ? sessionId : undefined
  } catch (_invalidEncoding) {
    return undefined
  }
}

/**
 * Retain each workflow resource's source Session until the resource is closed.
 * @param sessions - Client Session ownership service.
 * @returns resource provider with cancellation-bound release.
 */
export const workflowResourceProvider = (sessions: Pick<ISessions, 'retain'>): ResourceProvider<'team-workflow'> => ({
  protocol: 'team-workflow',
  async *open(address, { signal }) {
    const sourceId = parseWorkflowAddress(address)
    if (sourceId === undefined) throw new Error('Invalid workflow resource address.')
    const aborted = (): boolean => signal.aborted
    if (aborted()) return
    const reference = sessions.retain(sourceId, { source: 'teamWorkflow', signal })
    try {
      yield { ok: true, value: reference }
      if (!aborted()) await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => { resolve() }, { once: true })
      })
    } finally {
      reference.release()
    }
  },
})
