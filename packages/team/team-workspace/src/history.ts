/** Bounded merge of participant event windows with independently resumable source offsets. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionObservation } from '@deepseek-ai/dsh-session-query'
import type { TeamActivityEntry, TeamHistoryPage, TeamHistoryRequest } from './types.ts'
import { DISPATCH_MARKER_PREFIX } from './projection.ts'

function summarize(sourceSessionId: SessionId, event: SessionEvent, coordinatorId: SessionId | undefined): TeamActivityEntry | undefined {
  const base = { sourceSessionId, seq: event.seq, time: event.time }
  switch (event.type) {
    case 'user/message': {
      const source = event.data.source
      if (source.kind === 'agent-message') {
        const content = event.data.content
        if (source.senderSessionId === coordinatorId && content.some(block =>
          block.type === 'text' && block.text.startsWith(DISPATCH_MARKER_PREFIX))) return undefined
        const first = content[0]
        const body = first?.type === 'text' && first.text.startsWith('Agent ') && first.text.endsWith(' sent a message: ')
          ? content.slice(1) : content
        const text = body.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').slice(0, 2048)
        if (text.trim() === '') return undefined
        return {
          ...base,
          kind: 'message',
          senderSessionId: source.senderSessionId,
          recipientSessionId: sourceSessionId,
          text,
        }
      }
      if (source.kind === 'subagent-settled')
        return {
          ...base,
          kind: 'execution',
          senderSessionId: source.senderSessionId,
          recipientSessionId: sourceSessionId,
          text: source.summary,
        }
      return undefined
    }
    case 'assistant/message': {
      const text = event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').slice(0, 2048)
      return text.trim() === '' ? undefined : { ...base, kind: 'message', senderSessionId: sourceSessionId, text }
    }
    case 'workspace-team/review':
      return {
        ...base,
        kind: 'review',
        text: `#${event.data.revision} ${event.data.stage ?? 'requirements'} ${event.data.status}${
          event.data.deliveryRound === undefined ? '' : ` (round ${event.data.deliveryRound})`}: ${event.data.content.slice(0, 2048)}`,
      }
    case 'workspace-team/deliverable-review':
      return {
        ...base,
        kind: 'review',
        text: `#${event.data.revision} ${event.data.scope.label} ${event.data.status}: ${event.data.content.slice(0, 2048)}`,
      }
    case 'workspace-team/process':
      return { ...base,kind:'review',text:`${event.data.template.name} v${event.data.template.version} · ${event.data.status} · attempt ${event.data.attempt}` }
    case 'workspace-team/management':
    case 'workspace-team/organization': {
      const { departments, members } = event.data
      const entries = departments?.length ? departments : members
      return { ...base, kind: 'organization', text: entries.map(row => row.name).join(', ').slice(0, 2048) }
    }
    case 'workspace-team/assignment':
      return {
        ...base,
        kind: 'assignment',
        phase: event.data.request.phase,
        recipientSessionId: event.data.sessionId,
        ...(event.data.delegatedBy && { senderSessionId:event.data.delegatedBy }),
        ...(event.data.request.parentTaskId && { parentTaskId:event.data.request.parentTaskId }),
        text: `${event.data.request.subject}: ${event.data.error ?? event.data.status}`,
      }
    case 'team/task':
      return {
        ...base,
        kind: 'task',
        text: `${event.data.task.id}: ${event.data.task.subject} (${event.data.task.status})`,
      }
    case 'turn/start':
      return {
        ...base,
        kind: 'execution',
        executionState: 'running',
        text: `Turn ${event.data.turn} started`,
      }
    case 'turn/end': {
      const reason = event.data.reason.kind
      const states: Partial<Record<string, TeamActivityEntry['executionState']>> = {
        completed: 'completed',
        aborted: 'interrupted',
        interrupted: 'interrupted',
        forked: 'interrupted',
        error: 'failed',
        blocked: 'failed',
        'max-tokens': 'failed',
      }
      const executionState = states[reason]
      return {
        ...base,
        kind: 'execution',
        ...(executionState && { executionState }),
        text: `Turn ${event.data.turn}: ${reason}`,
      }
    }
    default:
      return undefined
  }
}

interface Source {
  id: SessionId
  end: number
  floor: number
  read(seq: number): SessionEvent | undefined
}

/**
 * Read a fixed raw-event budget, retaining a continuation even when every event was filtered.
 * @param ctx - Live and persisted Session readers.
 * @param ids - Exact authorized participant Sessions.
 * @param request - Exclusive offsets per participant.
 * @param budget - Maximum raw events inspected across the team.
 * @param signal - Cancellation for cold observations.
 * @returns Newest-first activity and continuation offsets.
 */
export async function readHistory(
  ctx: Context,
  ids: SessionId[],
  request: TeamHistoryRequest,
  budget: number,
  signal: AbortSignal,
): Promise<TeamHistoryPage> {
  const observations: SessionObservation[] = []
  const sources: Source[] = []
  const heads = new Map<string, number>()
  const before = new Map<string, number>()
  const ceilings = new Map(Object.entries(request.before ?? {}))
  const floors = new Map(Object.entries(request.after ?? {}))
  const entries: TeamActivityEntry[] = []
  try {
    for (const id of ids) {
      signal.throwIfAborted()
      const cut = await ctx.sessionQuery.observeSession(id, { signal, projectionMode: 'none' })
      observations.push(cut)
      const head = cut.cursor + 1
      heads.set(id, head)
      const end = Math.min(head, ceilings.get(id) ?? head)
      sources.push({
        id,
        end,
        floor: Math.max(cut.inheritedEventCount, floors.get(id) ?? 0),
        read: seq => cut.events[seq],
      })
      before.set(id, end)
    }
    for (let index = 0; index < budget; index++) {
      let selected: Source | undefined, latest: SessionEvent | undefined
      for (const source of sources) {
        if (source.end <= source.floor) continue
        const event = source.read(source.end - 1)
        if (
          event &&
          (!latest ||
            event.time > latest.time ||
            (event.time === latest.time && source.id < (selected?.id ?? source.id)))
        ) {
          selected = source
          latest = event
        }
      }
      if (!selected || !latest) break
      before.set(selected.id, --selected.end)
      const entry = summarize(selected.id, latest, ids[0])
      if (entry) entries.push(entry)
    }
    return {
      entries,
      heads: Object.fromEntries(heads),
      before: Object.fromEntries(before),
      hasMore: sources.some(source => source.end > source.floor),
    }
  } finally {
    for (const cut of observations) cut[Symbol.dispose]()
  }
}
