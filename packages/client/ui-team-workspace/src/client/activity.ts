/** Session-owned Client read model for bounded collaboration-history reads. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { TeamActivityEntry, TeamHistoryPage, TeamHistoryRequest } from '@deepseek-ai/dsh-team-workspace/types'

/** History and request state published through the framework's injected hook. */
export interface TeamActivitySnapshot {
  phase: 'loading' | 'ready' | 'error'
  entries: readonly TeamActivityEntry[]
  hasMore: boolean
  loadingOlder: boolean
  error?: string
}

interface TeamActivity {
  readonly source: ObservableSnapshot<TeamActivitySnapshot>
  loadOlder: () => void
  retry: () => void
  dispose: () => void
}

const FOLLOW_INTERVAL_MS = 2_000
const INITIAL: TeamActivitySnapshot = { phase: 'loading', entries: [], hasMore: false, loadingOlder: false }

/**
 * Merge overlapping windows by durable source identity and stable display order.
 * @param current - activity already delivered.
 * @param incoming - entries from successfully read windows.
 * @returns the newest-first display window.
 */
const merge = (current: readonly TeamActivityEntry[], incoming: readonly TeamActivityEntry[]): readonly TeamActivityEntry[] => {
  if (incoming.length === 0) return current
  const bySource = new Map<string, TeamActivityEntry>()
  for (const entry of current) bySource.set(`${entry.sourceSessionId}:${entry.seq}`, entry)
  for (const entry of incoming) {
    const key = `${entry.sourceSessionId}:${entry.seq}`
    if (!bySource.has(key)) bySource.set(key, entry)
  }
  if (bySource.size === current.length) return current
  return Array.from(bySource.values()).sort((a, b) => b.time - a.time
    || (a.sourceSessionId < b.sourceSessionId ? -1 : a.sourceSessionId > b.sourceSessionId ? 1 : b.seq - a.seq))
}

/**
 * Follow a team's event heads while visible, retaining loaded pages across view remounts.
 * @param read - Host history read with per-source cursors.
 * @param enabled - whether the bound Session currently has an enabled role team.
 * @returns observable activity and its pagination, retry and disposal commands.
 */
export const createTeamActivity = (
  read: (request: TeamHistoryRequest, signal: AbortSignal) => Promise<TeamHistoryPage>,
  enabled: () => boolean,
): TeamActivity => {
  const store = createSnapshotStore(INITIAL)
  let heads: TeamHistoryPage['heads'] | undefined
  let before: TeamHistoryPage['before'] | undefined
  let readers = 0
  let disposed = false
  let olderQueued = false
  let retryOlder = false
  let pending: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  /** Cancel reads from a hidden or disposed view. */
  const stop = () => {
    clearTimeout(timer)
    timer = undefined
    pending?.abort()
    pending = undefined
    olderQueued = false
    if (store.getSnapshot().loadingOlder) store.update((state) => { state.loadingOlder = false })
  }

  /**
   * Publish a successful page while preserving the other pagination direction.
   * @param entries - initial, older, or newly observed activity.
   * @param hasMore - whether the oldest cursor still has unread slots.
   */
  const publish = (entries: readonly TeamActivityEntry[], hasMore: boolean) => {
    const previous = store.getSnapshot()
    const merged = merge(previous.entries, entries)
    if (merged === previous.entries && previous.phase === 'ready' && previous.error === undefined
      && previous.hasMore === hasMore && !previous.loadingOlder) return
    store.set({ phase: 'ready', entries: merged, hasMore, loadingOlder: false })
  }

  /**
   * Read initial history, walk new activity to a stable checkpoint, or load one older page.
   * @param older - whether to continue at the oldest cursor.
   */
  const fetch = async (older: boolean) => {
    if (disposed || readers === 0 || pending !== undefined) return
    clearTimeout(timer)
    timer = undefined
    if (!enabled()) {
      timer = setTimeout(() => { void fetch(false) }, FOLLOW_INTERVAL_MS)
      return
    }
    if (older && (before === undefined || !store.getSnapshot().hasMore)) return
    const controller = new AbortController()
    pending = controller
    const { signal } = controller
    if (older) store.update((state) => { state.loadingOlder = true })
    try {
      if (older || heads === undefined) {
        const page = await read(older && before !== undefined ? { before } : {}, signal)
        if (signal.aborted) return
        before = page.before
        heads ??= page.heads
        retryOlder = false
        publish(page.entries, page.hasMore)
      } else {
        const after = heads
        let page = await read({ after }, signal)
        const nextHeads = page.heads
        const incoming = [...page.entries]
        while (page.hasMore) {
          if (signal.aborted) return
          page = await read({ after, before: page.before }, signal)
          incoming.push(...page.entries)
        }
        if (signal.aborted) return
        heads = nextHeads
        publish(incoming, store.getSnapshot().hasMore)
      }
    } catch (error) {
      if (signal.aborted) return
      retryOlder = older
      store.set({
        ...store.getSnapshot(), phase: 'error', loadingOlder: false,
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (pending === controller) {
        pending = undefined
        if (olderQueued) {
          olderQueued = false
          void fetch(true)
        } else if (readers > 0) {
          timer = setTimeout(() => { void fetch(retryOlder) }, FOLLOW_INTERVAL_MS)
        }
      }
    }
  }

  const source: ObservableSnapshot<TeamActivitySnapshot> = {
    getSnapshot: () => store.getSnapshot(),
    subscribe: (listener) => {
      const remove = store.subscribe(listener)
      readers++
      if (readers === 1) void fetch(retryOlder)
      return () => {
        remove()
        if (--readers === 0) stop()
      }
    },
  }

  return {
    source,
    retry: () => { void fetch(retryOlder) },
    loadOlder: () => {
      const state = store.getSnapshot()
      if (state.loadingOlder || !state.hasMore) return
      if (pending !== undefined) {
        olderQueued = true
        store.update((state) => { state.loadingOlder = true })
      } else {
        void fetch(true)
      }
    },
    dispose: () => {
      disposed = true
      stop()
    },
  }
}
