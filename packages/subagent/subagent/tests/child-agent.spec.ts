import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm/types'
import { type SessionId } from '@deepseek-ai/dsh-session'
import type { Session as SessionInterface } from '@deepseek-ai/dsh-session'
import { MemorySessionDataService, createUnpublishedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { resolveChildAgentOptions, resolveChildDepth } from '../src/child-agent.ts'

async function parentAgent(ctx: Context): Promise<Agent> {
  const id = brandString<SessionId>('parent')
  const options = {
    provider: 'parent-provider',
    model: 'parent-model',
    reasoningEffort: brandString<ReasoningEffortId>('high'),
    maxTokens: 512,
  }
  let selection: Readonly<ModelSelection> = options
  return {
    id,
    options,
    model: {
      current: () => ({ ...selection }),
      select(next: Readonly<ModelSelection>) { selection = { ...next } },
    },
    session: await createUnpublishedSession(ctx, { id }) as SessionInterface,
  } as Agent
}

/** A fresh in-memory fixture Context for one test; the test owns its disposal. */
async function memoryContext(): Promise<Context> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(MemorySessionDataService)
  return ctx
}

describe('child Agent options', () => {
  it('clears an inherited output reservation only when the child explicitly requests the model default', async () => {
    const ctx = await memoryContext()
    const parent = await parentAgent(ctx)
    expect(resolveChildAgentOptions(parent, undefined, 1).maxTokens).toBe(512)
    expect(resolveChildAgentOptions(parent, { maxTokens: undefined }, 1).maxTokens).toBeUndefined()
    expect(resolveChildAgentOptions(parent, { maxTokens: 256 }, 1).maxTokens).toBe(256)
    expect(parent.options.maxTokens).toBe(512)
  })

  it('keeps a parent explicit output clear when delegating again from an inherited request header', async () => {
    const ctx = await memoryContext()
    const parent = await parentAgent(ctx)
    parent.options.maxTokens = undefined
    parent.session.append('request/header', { reason: 'initial', header: {
      config: { provider: 'parent-provider', model: 'parent-model', maxTokens: 65536 },
    } })
    parent.model.select({ provider: 'parent-provider', model: 'parent-model', contextBudget: { contextWindow: 32000 } })
    const child = resolveChildAgentOptions(parent, undefined, 1)
    expect(child.maxTokens).toBeUndefined()
    expect(child.contextBudget).toEqual({ contextWindow: 32000 })
  })

  it('inherits a resumed parent output reservation for its private budget', async () => {
    const ctx = await memoryContext()
    const parent = await parentAgent(ctx)
    delete parent.options.maxTokens
    parent.session.append('request/header', { reason: 'initial', header: {
      config: { provider: 'parent-provider', model: 'parent-model', maxTokens: 2048 },
    } })
    expect(resolveChildAgentOptions(parent, undefined, 1).maxTokens).toBe(2048)
  })

  it('inherits the live context budget and preserves it across route changes', async () => {
    const ctx = await memoryContext()
    const parent = await parentAgent(ctx)
    const contextBudget = { contextWindow: 32000 }
    parent.model.select({ provider: 'parent-provider', model: 'parent-model', contextBudget })
    expect(resolveChildAgentOptions(parent, undefined, 1).contextBudget).toEqual(contextBudget)
    expect(resolveChildAgentOptions(parent, { model: 'child-model' }, 1).contextBudget).toEqual(contextBudget)
    expect(resolveChildAgentOptions(parent, { contextBudget: { contextWindow: 16000 } }, 1).contextBudget)
      .toEqual({ contextWindow: 16000 })
    parent.options.contextBudget = contextBudget
    parent.model.select({ provider: 'parent-provider', model: 'parent-model' })
    expect(resolveChildAgentOptions(parent, undefined, 1).contextBudget).toBeUndefined()
  })

  it('inherits the parent effort when no route is supplied', async () => {
    const ctx = await memoryContext()
    expect(resolveChildAgentOptions(await parentAgent(ctx), undefined, 1)).toEqual({
      provider: 'parent-provider',
      model: 'parent-model',
      reasoningEffort: 'high',
      maxTokens: 512,
      subagentDepth: 1,
    })
  })

  it('clears parent effort through an explicit undefined override', async () => {
    const ctx = await memoryContext()
    const parent = await parentAgent(ctx)
    const child = resolveChildAgentOptions(parent, {
      provider: 'parent-provider', model: 'parent-model', reasoningEffort: undefined,
    }, 1)
    expect(child.reasoningEffort).toBeUndefined()
    expect(parent.options.reasoningEffort).toBe('high')
  })

  it('inherits compatible effort when only one route field is overridden', async () => {
    const ctx = await memoryContext()
    expect(resolveChildAgentOptions(await parentAgent(ctx), { model: 'parent-model' }, 1).reasoningEffort).toBe('high')
  })

  it('clears an inherited effort when the child route changes', async () => {
    const ctx = await memoryContext()
    expect(resolveChildAgentOptions(await parentAgent(ctx), { model: 'child-model' }, 1)).toEqual({
      provider: 'parent-provider',
      model: 'child-model',
      maxTokens: 512,
      subagentDepth: 1,
    })
  })

  it('keeps an explicit child effort when the child route changes', async () => {
    const ctx = await memoryContext()
    expect(resolveChildAgentOptions(await parentAgent(ctx), {
      provider: 'child-provider',
      model: 'child-model',
      reasoningEffort: brandString<ReasoningEffortId>('max'),
    }, 1)).toEqual({
      provider: 'child-provider',
      model: 'child-model',
      reasoningEffort: 'max',
      maxTokens: 512,
      subagentDepth: 1,
    })
  })

  it('inherits a parent choice before the parent uses it in a request', async () => {
    const ctx = await memoryContext()
    const parent = await parentAgent(ctx)
    parent.session.append('request/header', {
      header: {
        config: {
          provider: 'previous-provider',
          model: 'previous-model',
        },
      },
      reason: 'initial',
    })
    parent.model.select({ provider: 'current-provider', model: 'current-model', reasoningEffort: brandString<ReasoningEffortId>('low') })

    expect(resolveChildAgentOptions(parent, undefined, 1)).toEqual({
      provider: 'current-provider',
      model: 'current-model',
      reasoningEffort: 'low',
      maxTokens: 512,
      subagentDepth: 1,
    })
  })

  it('keeps adapter-defaulted effort absent from the inherited choice', async () => {
    const ctx = await memoryContext()
    const parent = await parentAgent(ctx)
    parent.model.select({ provider: 'parent-provider', model: 'parent-model' })
    parent.session.append('request/header', {
      reason: 'initial',
      header: { config: { provider: 'parent-provider', model: 'parent-model', reasoningEffort: brandString<ReasoningEffortId>('high') }, adapterDefaults: { reasoningEffort: true } },
    })
    expect(resolveChildAgentOptions(parent, undefined, 1)).toEqual({
      provider: 'parent-provider', model: 'parent-model', maxTokens: 512, subagentDepth: 1,
    })
  })
})

describe('delegation depth limits', () => {
  it.each([-1, -0, 0.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects an invalid runtime depth %s', async (depth) => {
    const ctx = await memoryContext()
    const parent = await parentAgent(ctx)
    parent.options.subagentDepth = depth
    expect(() => resolveChildDepth(parent, undefined)).toThrow(expect.objectContaining({
      name: 'SubagentError', code: 'INVALID_DEPTH', message: 'agent subagentDepth must be a non-negative safe integer',
    }))
  })

  it('rejects a child depth beyond the exact integer range', async () => {
    const ctx = await memoryContext()
    const parent = await parentAgent(ctx)
    parent.options.subagentDepth = Number.MAX_SAFE_INTEGER
    expect(() => resolveChildDepth(parent, undefined)).toThrow(expect.objectContaining({
      name: 'SubagentError', code: 'INVALID_DEPTH', message: 'subagent child depth exceeds the safe-integer range',
    }))
  })
})
