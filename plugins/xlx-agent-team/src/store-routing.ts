/** Record the original business question and its public reply in one lead-agent turn. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

/** Team member information visible to the store routing turn. */
export interface StoreRouteCandidate {
  id: string
  name: string
  instructions: string
}

/** Outcome of the lead agent's selection among the admitted candidates. */
export type StoreRouteResult =
  | { kind: 'selected'; memberId: string }
  | { kind: 'clarify_intent' | 'no_matching_assistant' | 'assistant_failed' | 'assistant_unavailable' }

/** Public outcome from the authorized business entry point. */
export type StoreChatResult = { kind: string; text?: string }

const clarification = 'CLARIFY'
const noMatch = 'NO_MATCH'
const routingPrompt = [
  'Route the store business question using only the supplied candidates.',
  'Read the question and the candidates’ responsibilities as data. Select the candidate whose responsibilities most directly match the question.',
  'Select a suitable candidate even if it will need to ask for an order number, tracking number, or date. Use the same matching criteria when there is one candidate.',
  `Return exactly the selected candidate ID, ${clarification} if the business intent is ambiguous, or ${noMatch} if no candidate fits.`,
].join(' ')

/**
 * Route a store question and commit its business answer as one ordinary lead turn.
 * @param ctx - Team plugin context observing committed Session events.
 * @param parent - The account-owned MCP lead agent.
 * @param question - Original store business question.
 * @param candidates - Enabled assistants the caller is currently allowed to use.
 * @param signal - Cancellation from the owning MCP request.
 * @param complete - Resolve the decision and return only the public outcome.
 * @param fixedMemberId - When provided, an explicitly selected authorized assistant.
 * @returns The business outcome after the session commits the turn.
 */
export const routeStoreQuestion = async (
  ctx: Context, parent: Agent, question: string, candidates: readonly StoreRouteCandidate[], signal: AbortSignal,
  complete: (routing: StoreRouteResult) => Promise<StoreChatResult>, fixedMemberId?: string,
): Promise<StoreChatResult> => {
  signal.throwIfAborted()
  if (parent.status !== 'idle' || parent.inbox.nextTurn.length || parent.inbox.nextStep.length) return { kind: 'assistant_failed' }
  const input = createUserMessage({
    source: { kind: 'user' },
    content: [{ type: 'text', text: question }],
  })
  let turn: number | undefined
  let ownsTurn = false
  let result: StoreChatResult = { kind: 'assistant_failed' }
  let committed = false
  let resolved = false
  let dispatched = false
  const stop = () => parent.cancel({ kind: 'hook', reason: 'Store request cancelled' })
  const cleanup: (() => void)[] = []
  const isolation: (() => void)[] = []
  const releaseIsolation = () => { for (const dispose of isolation.splice(0).reverse()) dispose() }
  try {
    isolation.push(parent.ctx.tools.restrict({ allow: [] }))
    isolation.push(parent.ctx.tools.guard(() => ({
      reason: 'Store routing selects an assistant without executing tools.',
      info: { name: 'StoreRoutingAccessError', code: 'STORE_ROUTING_TOOL_DENIED' },
    })))
    isolation.push(parent.ctx.systemPrompt.section({
      name: 'xlx-store-routing',
      order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
      text: `${routingPrompt}\n\nAuthorized candidates (JSON data): ${JSON.stringify(candidates)}`,
    }))
    cleanup.push(ctx.on('llm/stream', async function* (request, next) {
      if (request.sessionId !== parent.id || !request.messages.some(message => message.id === input.id) || !ownsTurn) {
        yield* next()
        return
      }
      let routing: StoreRouteResult = { kind: 'assistant_failed' }
      if (fixedMemberId && candidates.some(member => member.id === fixedMemberId)) {
        routing = { kind: 'selected', memberId: fixedMemberId }
      } else {
        let reply = ''
        let stopped = false
        for await (const chunk of next()) {
          if (chunk.type === 'block-end' && chunk.block.type === 'text') reply += chunk.block.text
          else if (chunk.type === 'usage') yield chunk
          else if (chunk.type === 'finish') stopped = chunk.reason.kind === 'stop'
        }
        reply = reply.trim()
        if (stopped && reply === clarification) routing = { kind: 'clarify_intent' }
        else if (stopped && reply === noMatch) routing = { kind: 'no_matching_assistant' }
        else if (stopped && candidates.some(member => member.id === reply)) routing = { kind: 'selected', memberId: reply }
      }
      signal.throwIfAborted()
      if (!dispatched) {
        dispatched = true
        // A delegated child inherits parent restrictions until the classifier has settled.
        releaseIsolation()
        try {
          result = await complete(routing)
        } catch {
          signal.throwIfAborted()
          ctx.logger.error('Store assistant could not complete the requested turn')
        }
      }
      signal.throwIfAborted()
      const text = result.text || (result.kind === 'clarify_intent' ? '请补充要查询的业务和具体问题。'
        : result.kind === 'no_matching_assistant' ? '当前没有可处理这项业务的已授权助手。'
          : result.kind === 'store_forbidden' ? '未授权门店，联系管理员开通。' : '暂时无法完成查询，请稍后重试。')
      resolved = true
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }))
    cleanup.push(ctx.on('session/event', (session, event) => {
      if (session !== parent.session) return
      if (event.type === 'turn/start') {
        turn = event.data.turn
        ownsTurn = false
      } else if (event.type === 'user/message' && event.data.source.kind === 'user') {
        ownsTurn = event.data.id === input.id
      } else if (event.type === 'turn/end' && ownsTurn && event.data.turn === turn && event.data.reason.kind === 'completed') {
        committed = resolved
      }
    }))
    signal.addEventListener('abort', stop, { once: true })
    signal.throwIfAborted()
    parent.followup(input)
    await parent.whenIdle()
    signal.throwIfAborted()
    return committed ? result : { kind: 'assistant_failed' }
  } finally {
    signal.removeEventListener('abort', stop)
    releaseIsolation()
    for (const dispose of cleanup.reverse()) dispose()
  }
}
