import { afterEach, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamActivityEntry, TeamHistoryPage, TeamHistoryRequest } from '@deepseek-ai/dsh-team-workspace/types'
import { createTeamActivity } from '../src/client/activity.ts'

afterEach(() => { vi.useRealTimers() })

const rootId = 'root' as SessionId
const childId = 'child' as SessionId
const event = (sourceSessionId: SessionId, seq: number, time: number): TeamActivityEntry => ({
  sourceSessionId, seq, time, kind: 'message', text: `Message ${seq}`,
})

it('retains snapshot identity on empty and duplicate deltas while advancing filtered heads', async () => {
  vi.useFakeTimers()
  const visible = event(childId, 1, 100)
  const read = vi.fn<(query: TeamHistoryRequest, signal: AbortSignal) => Promise<TeamHistoryPage>>()
    .mockResolvedValueOnce({ entries: [visible], before: { [childId]: 1 }, heads: { [childId]: 2 }, hasMore: false })
    .mockResolvedValueOnce({ entries: [], before: {}, heads: { [childId]: 3 }, hasMore: false })
    .mockResolvedValueOnce({ entries: [{ ...visible }], before: {}, heads: { [childId]: 4 }, hasMore: false })
    .mockResolvedValueOnce({ entries: [], before: {}, heads: { [childId]: 5 }, hasMore: false })
  const activity = createTeamActivity(read, () => true)
  const notify = vi.fn()
  const remove = activity.source.subscribe(notify)
  try {
    await vi.advanceTimersByTimeAsync(0)
    const snapshot = activity.source.getSnapshot()
    notify.mockClear()
    await vi.advanceTimersByTimeAsync(6_000)
    expect(activity.source.getSnapshot()).toBe(snapshot)
    expect(notify).not.toHaveBeenCalled()
    expect(read.mock.calls.map(([query]) => query)).toEqual([
      {}, { after: { [childId]: 2 } }, { after: { [childId]: 3 } }, { after: { [childId]: 4 } },
    ])
  } finally { remove(); activity.dispose() }
})

it('publishes initial empty history and clears a polling error after an empty successful retry', async () => {
  vi.useFakeTimers()
  const read = vi.fn<(query: TeamHistoryRequest, signal: AbortSignal) => Promise<TeamHistoryPage>>()
    .mockResolvedValueOnce({ entries: [], before: {}, heads: { [rootId]: 1 }, hasMore: false })
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ entries: [], before: {}, heads: { [rootId]: 2 }, hasMore: false })
  const activity = createTeamActivity(read, () => true)
  const remove = activity.source.subscribe(() => undefined)
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(activity.source.getSnapshot().phase).toBe('ready')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(activity.source.getSnapshot().error).toBe('Offline')
    activity.retry()
    await vi.advanceTimersByTimeAsync(0)
    expect(activity.source.getSnapshot()).toEqual({ phase: 'ready', entries: [], hasMore: false, loadingOlder: false })
  } finally { remove(); activity.dispose() }
})

it('advances older cursors across empty pages and publishes loading completion and exhaustion', async () => {
  vi.useFakeTimers()
  const visible = event(rootId, 8, 100)
  const heads = { [rootId]: 9 }
  const read = vi.fn<(query: TeamHistoryRequest, signal: AbortSignal) => Promise<TeamHistoryPage>>()
    .mockResolvedValueOnce({ entries: [visible], before: { [rootId]: 8 }, heads, hasMore: true })
    .mockResolvedValueOnce({ entries: [], before: { [rootId]: 4 }, heads, hasMore: true })
    .mockResolvedValueOnce({ entries: [], before: { [rootId]: 0 }, heads, hasMore: false })
  const activity = createTeamActivity(read, () => true)
  const remove = activity.source.subscribe(() => undefined)
  try {
    await vi.advanceTimersByTimeAsync(0)
    activity.loadOlder()
    expect(activity.source.getSnapshot().loadingOlder).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(activity.source.getSnapshot()).toEqual({ phase: 'ready', entries: [visible], hasMore: true, loadingOlder: false })
    activity.loadOlder()
    await vi.advanceTimersByTimeAsync(0)
    expect(read.mock.calls.map(([query]) => query)).toEqual([{}, { before: { [rootId]: 8 } }, { before: { [rootId]: 4 } }])
    expect(activity.source.getSnapshot()).toEqual({ phase: 'ready', entries: [visible], hasMore: false, loadingOlder: false })
  } finally { remove(); activity.dispose() }
})

it('catches up across all new pages after remount and continues to page backward independently', async () => {
  vi.useFakeTimers()
  const oldEntry = event(rootId, 5, 100)
  const newEntry = event(childId, 4, 800)
  const middleEntry = event(rootId, 6, 400)
  const olderEntry = event(rootId, 1, 20)
  const initialHeads = { [rootId]: 6 }
  const latestHeads = { [rootId]: 7, [childId]: 5 }
  const initialBefore = { [rootId]: 5 }
  const newPageBefore = { [rootId]: 7, [childId]: 4 }
  const read = vi.fn<(query: TeamHistoryRequest, signal: AbortSignal) => Promise<TeamHistoryPage>>()
    .mockResolvedValueOnce({ entries: [oldEntry], before: initialBefore, heads: initialHeads, hasMore: true })
    .mockResolvedValueOnce({ entries: [newEntry], before: newPageBefore, heads: latestHeads, hasMore: true })
    .mockResolvedValueOnce({ entries: [middleEntry, newEntry], before: latestHeads, heads: latestHeads, hasMore: false })
    .mockResolvedValueOnce({ entries: [olderEntry, oldEntry], before: { [rootId]: 1 }, heads: latestHeads, hasMore: false })
  const activity = createTeamActivity(read, () => true)
  let unsubscribe = activity.source.subscribe(() => undefined)
  await vi.advanceTimersByTimeAsync(0)
  expect(activity.source.getSnapshot().entries).toEqual([oldEntry])
  unsubscribe()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(read).toHaveBeenCalledTimes(1)

  unsubscribe = activity.source.subscribe(() => undefined)
  await vi.advanceTimersByTimeAsync(0)
  expect(read.mock.calls.map(([query]) => query)).toEqual([
    {}, { after: initialHeads }, { after: initialHeads, before: newPageBefore },
  ])
  expect(activity.source.getSnapshot().entries).toEqual([newEntry, middleEntry, oldEntry])
  activity.loadOlder()
  await vi.advanceTimersByTimeAsync(0)
  expect(read.mock.calls.at(-1)?.[0]).toEqual({ before: initialBefore })
  expect(activity.source.getSnapshot()).toEqual({
    phase: 'ready', entries: [newEntry, middleEntry, oldEntry, olderEntry], hasMore: false, loadingOlder: false,
  })
  unsubscribe()
  activity.dispose()
})

it('retries an older-page failure from the same offset without losing visible events', async () => {
  vi.useFakeTimers()
  const visible = event(rootId, 5, 100)
  const before = { [rootId]: 5 }
  const heads = { [rootId]: 6 }
  const read = vi.fn<(query: TeamHistoryRequest, signal: AbortSignal) => Promise<TeamHistoryPage>>()
    .mockResolvedValueOnce({ entries: [visible], before, heads, hasMore: true })
    .mockRejectedValueOnce(new Error('Disconnected'))
    .mockResolvedValueOnce({ entries: [], before: { [rootId]: 1 }, heads, hasMore: false })
  const activity = createTeamActivity(read, () => true)
  const remove = activity.source.subscribe(() => undefined)
  await vi.advanceTimersByTimeAsync(0)
  activity.loadOlder()
  await vi.advanceTimersByTimeAsync(0)
  expect(activity.source.getSnapshot()).toMatchObject({ phase: 'error', entries: [visible], error: 'Disconnected' })
  activity.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(read.mock.calls.map(([query]) => query)).toEqual([{}, { before }, { before }])
  expect(activity.source.getSnapshot()).toEqual({ phase: 'ready', entries: [visible], hasMore: false, loadingOlder: false })
  remove()
  activity.dispose()
})

it('shares one history read across Chat and Team and cancels only after both leave', async () => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<TeamHistoryPage>()
  const read = vi.fn<(query: TeamHistoryRequest, signal: AbortSignal) => Promise<TeamHistoryPage>>()
    .mockReturnValue(pending.promise)
  const activity = createTeamActivity(read, () => true)
  const removeChat = activity.source.subscribe(() => undefined)
  const removeTeam = activity.source.subscribe(() => undefined)
  try {
    expect(read).toHaveBeenCalledTimes(1)
    const signal = read.mock.calls[0]![1]
    removeTeam()
    expect(signal.aborted).toBe(false)
    removeChat()
    expect(signal.aborted).toBe(true)
    pending.resolve({ entries: [event(childId, 1, 100)], before: {}, heads: {}, hasMore: false })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(read).toHaveBeenCalledTimes(1)
    expect(activity.source.getSnapshot().entries).toEqual([])
  } finally {
    activity.dispose()
  }
})
