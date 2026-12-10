import { expect, it, vi } from 'vitest'
import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { parseWorkflowAddress, workflowAddress, workflowResourceProvider } from '../src/client/workflow-sidebar.ts'

const sourceId = 'source/session' as SessionId

it('retains the source Session encoded in the address and releases it after cancellation', async () => {
  const release = vi.fn()
  const reference: SessionReference = {
    sessionId: sourceId,
    get binding(): never { throw new Error('The resource does not read the binding.') },
    get ready(): never { throw new Error('The resource does not await initial history.') },
    release,
    [Symbol.dispose]: release,
  }
  const retain = vi.fn<ISessions['retain']>().mockReturnValue(reference)
  const signal = new AbortController()
  const provider = workflowResourceProvider({ retain })
  const stream = provider.open(workflowAddress(sourceId), { signal: signal.signal })[Symbol.asyncIterator]()
  const opened = await stream.next()
  expect(opened.done).toBe(false)
  if (opened.done || !opened.value.ok) throw new Error('The source resource was not opened.')
  expect(opened.value.value).toBe(reference)
  expect(retain).toHaveBeenCalledWith(sourceId, { source: 'teamWorkflow', signal: signal.signal })
  expect(release).not.toHaveBeenCalled()
  signal.abort()
  expect(await stream.next()).toEqual({ done: true, value: undefined })
  expect(release).toHaveBeenCalledOnce()
})

it('rejects unrelated or malformed addresses without retaining a Session', async () => {
  const retain = vi.fn<ISessions['retain']>()
  const provider = workflowResourceProvider({ retain })
  for (const address of ['https://example.com', 'dsh-resource://team-workflow/session/', 'dsh-resource://team-workflow/session/%ZZ']) {
    expect(parseWorkflowAddress(address)).toBeUndefined()
    await expect(provider.open(address, { signal: new AbortController().signal })[Symbol.asyncIterator]().next()).rejects.toThrow('Invalid workflow resource address')
  }
  expect(parseWorkflowAddress(workflowAddress(sourceId))).toBe(sourceId)
  expect(retain).not.toHaveBeenCalled()
})

it('does not retain an already cancelled resource and releases an early-closed occurrence', async () => {
  const release = vi.fn()
  const reference: SessionReference = {
    sessionId: sourceId,
    get binding(): never { throw new Error('No binding read.') },
    get ready(): never { throw new Error('No readiness read.') },
    release,
    [Symbol.dispose]: release,
  }
  const retain = vi.fn<ISessions['retain']>().mockReturnValue(reference)
  const provider = workflowResourceProvider({ retain })
  const cancelled = AbortSignal.abort()
  const skipped = provider.open(workflowAddress(sourceId), { signal: cancelled })[Symbol.asyncIterator]()
  expect(await skipped.next()).toEqual({ done: true, value: undefined })
  expect(retain).not.toHaveBeenCalled()
  const stream = provider.open(workflowAddress(sourceId), { signal: new AbortController().signal })[Symbol.asyncIterator]()
  await stream.next()
  await stream.return?.()
  expect(release).toHaveBeenCalledOnce()
})
