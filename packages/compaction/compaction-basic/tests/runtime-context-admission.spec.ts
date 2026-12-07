/** Real automatic compaction and AgentLoop request-admission regression. */
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage, LlmAdapter, type ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import BasicCompaction from '@deepseek-ai/dsh-compaction-basic'
import { expect, it } from 'vitest'

class CompactionAdapter extends LlmAdapter {
  readonly conversation: GenerateOptions[] = []
  readonly summaries: GenerateOptions[] = []

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, context: { contextWindow: 2048 } })
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const last = options.messages.at(-1)
    const summarizing = last?.content.some(block => block.type === 'text' && block.text.includes('CONTEXT CHECKPOINT COMPACTION')) === true
    if (summarizing) this.summaries.push(options)
    else this.conversation.push(options)
    if (!summarizing && this.conversation.length === 1) {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: brandString<ToolCallId>('work-call'), name: 'work', arguments: '{}' } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      const text = summarizing ? 'Earlier work completed.' : 'TASK COMPLETE'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}

it('retains required cwd in the first request after proactive compaction with optional context disabled', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-compaction-admission-')))
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx, {
      workingDirectory: true, systemPrompt: { includeHarnessIdentity: false, includeRuntimeContext: false },
    })
    await ctx.plugin(TokenMeter)
    const adapter = new CompactionAdapter()
    ctx.llm.registerAdapter(['mock'], adapter)
    ctx.tools.register(defineContentToolFixture({
      name: 'work', description: 'Do work.', parameters: {}, async execute() { return [{ type: 'text', text: 'work done' }] },
    }))
    await ctx.plugin(BasicCompaction, {
      auto: true, thresholdRatio: 0.5, headroomTokens: 0, retainTokens: 20, maxTokens: 32, compactionRetries: 0,
    })
    const harness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(brandString<SessionId>('compaction-admission'), { provider: 'mock', model: 'mock' }, { cwd: root })
    agent.followup(createUserMessage({
      content: [{ type: 'text', text: 'Old context evidence. '.repeat(700) + 'Do work once, then finish.' }], source: { kind: 'user' },
    }))
    await agent.whenIdle()
    const events = agent.session.snapshotEvents()
    const summary = events.find(event => event.type === 'compaction/summary')
    const snapshots = events.filter(event => event.type === 'user/message' && event.data.source.kind === 'runtime-context')
    expect(summary?.data.shadowedSeqs).toContain(snapshots[0]?.seq)
    expect(snapshots).toHaveLength(2)
    expect(adapter.summaries).toHaveLength(1)
    expect(adapter.conversation).toHaveLength(2)
    for (const request of adapter.conversation) {
      expect(request.messages.some(message => message.role === 'user' && message.source?.kind === 'runtime-context'
        && message.content.some(block => block.type === 'text' && block.text.includes(JSON.stringify(root))))).toBe(true)
    }
    expect(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user')).toHaveLength(1)
    expect(events.findLast(event => event.type === 'turn/end')?.data.reason.kind).toBe('completed')
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

class BudgetAdapter extends CompactionAdapter {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.conversation.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it.each(['missing-provider', 'auto-disabled', 'estimator-failure', 'provider-disposal'] as const)(
  'rejects explicit budgets without adapter dispatch when %s', async (mode) => {
    const ctx = new Context()
    try {
      await mountAgentLoopTestDependencies(ctx, { systemPrompt: { includeHarnessIdentity: false, includeRuntimeContext: false } })
      const adapter = new BudgetAdapter()
      ctx.llm.registerAdapter(['mock'], adapter)
      if (mode !== 'missing-provider') {
        await ctx.plugin(TokenMeter)
        const provider = await ctx.plugin(BasicCompaction, { auto: false })
        if (mode === 'provider-disposal') await provider.dispose()
        if (mode === 'estimator-failure') ctx.tokenMeter.measure = () => { throw new Error('estimation unavailable') }
      }
      const harness = await mountAgentLoopTestHarness(ctx)
      const agent = await harness.create(brandString<SessionId>('budget-' + mode), {
        provider: 'mock', model: 'mock', maxTokens: 32, contextBudget: { contextWindow: 256 },
      })
      agent.followup(createUserMessage({ content: [{ type: 'text', text: 'large input '.repeat(400) }], source: { kind: 'user' } }))
      await agent.whenIdle()
      expect(adapter.conversation).toEqual([])
      expect(agent.session.snapshotEvents().findLast(event => event.type === 'turn/end')?.data.reason)
        .toMatchObject({ kind: 'error', error: { code: mode === 'auto-disabled' ? 'CONTEXT_BUDGET_EXCEEDED' : 'CONTEXT_BUDGET_UNAVAILABLE' } })
    } finally { await ctx.fiber.dispose() }
  },
)

it('keeps two Agents independent and rejects a same-model budget decrease before dispatch', async () => {
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { includeHarnessIdentity: false, includeRuntimeContext: false } })
    await ctx.plugin(TokenMeter)
    await ctx.plugin(BasicCompaction, { auto: false })
    const adapter = new BudgetAdapter()
    ctx.llm.registerAdapter(['mock'], adapter)
    const harness = await mountAgentLoopTestHarness(ctx)
    const first = await harness.create(brandString<SessionId>('budget-first'), {
      provider: 'mock', model: 'mock', maxTokens: 32, contextBudget: { contextWindow: 1800 },
    })
    const second = await harness.create(brandString<SessionId>('budget-second'), {
      provider: 'mock', model: 'mock', maxTokens: 32, contextBudget: { contextWindow: 1024 },
    })
    first.followup(createUserMessage({ content: [{ type: 'text', text: 'context '.repeat(100) }], source: { kind: 'user' } }))
    await first.whenIdle()
    expect(adapter.conversation).toHaveLength(1)
    first.model.select({ provider: 'mock', model: 'mock', contextBudget: { contextWindow: 64 } })
    first.followup(createUserMessage({ content: [{ type: 'text', text: 'continue' }], source: { kind: 'user' } }))
    await first.whenIdle()
    expect(adapter.conversation).toHaveLength(1)
    expect(second.model.current()?.contextBudget).toEqual({ contextWindow: 1024 })
    expect(second.session.snapshotEvents()).toEqual([])
    expect((await ctx.llm.resolveModelInfo('mock', 'mock')).context).toEqual({ contextWindow: 2048 })
    const header = first.session.requestHeader()
    expect(header?.contextBudget).toEqual({ contextWindow: 64 })
    expect(header?.config).not.toHaveProperty('contextBudget')
    expect(first.session.requestContext()?.contextWindow).toBe(64)
    expect(adapter.conversation[0]).not.toHaveProperty('contextBudget')
  } finally { await ctx.fiber.dispose() }
})

it.each(['system', 'tool-schema', 'compaction-failure'] as const)('admits the complete request and fails closed on %s growth', async (mode) => {
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { includeHarnessIdentity: false, includeRuntimeContext: false } })
    await ctx.plugin(TokenMeter)
    const fiber = await ctx.plugin(BasicCompaction, { auto: mode === 'compaction-failure', headroomTokens: 0, maxTokens: 32, retainTokens: 0 })
    const engine = ctx.compaction
    if (mode === 'compaction-failure') engine.compactIfNeeded = async () => { throw new Error('summary unavailable') }
    const adapter = new BudgetAdapter()
    ctx.llm.registerAdapter(['mock'], adapter)
    if (mode === 'system') ctx.systemPrompt.section({ name: 'large', text: 'system policy '.repeat(500), order: 0, replacement: '', retirement: 'Policy retired.' })
    if (mode === 'tool-schema') ctx.tools.register(defineContentToolFixture({
      name: 'large', description: 'tool policy '.repeat(500), parameters: {}, execute: async () => [],
    }))
    const harness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(brandString<SessionId>('budget-full-' + mode), {
      provider: 'mock', model: 'mock', maxTokens: 32, contextBudget: { contextWindow: 256 },
    })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: mode === 'compaction-failure' ? 'input '.repeat(500) : 'hello' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(adapter.conversation).toEqual([])
    expect(agent.session.snapshotEvents().findLast(event => event.type === 'turn/end')?.data.reason)
      .toMatchObject({ kind: 'error', error: { code: 'CONTEXT_BUDGET_EXCEEDED' } })
    await fiber.dispose()
  } finally { await ctx.fiber.dispose() }
})

it('continues a short conversation after selecting a 32K budget with the default compaction policy', async () => {
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { includeHarnessIdentity: false, includeRuntimeContext: false } })
    await ctx.plugin(TokenMeter)
    await ctx.plugin(BasicCompaction)
    const adapter = new class extends BudgetAdapter {
      override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
        return Promise.resolve({ provider, id: model, name: model, context: { contextWindow: 128000 }, defaultMaxTokens: 4096 })
      }
    }()
    ctx.llm.registerAdapter(['mock'], adapter)
    const harness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(brandString<SessionId>('budget-default-headroom'), { provider: 'mock', model: 'mock' })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(adapter.conversation).toHaveLength(1)
    agent.model.select({ provider: 'mock', model: 'mock', contextBudget: { contextWindow: 32000 } })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'continue' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(adapter.conversation).toHaveLength(2)
    expect(agent.session.requestContext()?.contextWindow).toBe(32000)
    expect(agent.session.snapshotEvents().findLast(event => event.type === 'turn/end')?.data.reason.kind).toBe('completed')
    expect(agent.session.snapshotEvents().filter(event => event.type === 'compaction/summary')).toEqual([])
  } finally { await ctx.fiber.dispose() }
})

it('rejects a lowered budget using retained provider usage rather than a smaller text estimate', async () => {
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { includeHarnessIdentity: false, includeRuntimeContext: false } })
    await ctx.plugin(TokenMeter)
    await ctx.plugin(BasicCompaction, { auto: false })
    const adapter = new class extends BudgetAdapter {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        this.conversation.push(options)
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } }
        yield { type: 'usage', usage: { inputTokens: 1000, outputTokens: 10 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }()
    ctx.llm.registerAdapter(['mock'], adapter)
    const harness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(brandString<SessionId>('budget-usage-anchor'), {
      provider: 'mock', model: 'mock', maxTokens: 32, contextBudget: { contextWindow: 2048 },
    })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(adapter.conversation).toHaveLength(1)
    expect(ctx.tokenMeter.measure(agent.session).baseline).toMatchObject({ kind: 'usage', tokens: 1010 })
    agent.model.select({ provider: 'mock', model: 'mock', contextBudget: { contextWindow: 512 } })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'continue' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(adapter.conversation).toHaveLength(1)
    expect(agent.session.snapshotEvents().findLast(event => event.type === 'turn/end')?.data.reason)
      .toMatchObject({ kind: 'error', error: { code: 'CONTEXT_BUDGET_EXCEEDED' } })
  } finally { await ctx.fiber.dispose() }
})
