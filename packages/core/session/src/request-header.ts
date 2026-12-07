/** Budget compatibility markers and explicit output controls over Session definitions. */

import type { Session } from './session.ts'
import type { EpochHeader } from './types.ts'

/**
 * Require budget-aware readers before writing data whose budget must survive replay.
 * Repeated markers are valid and carry no runtime resources.
 * @param session - Session receiving the following budget-bearing record.
 */
export function markContextBudgetRequired(session: Session): void {
  session.append('context-budget/required', { version: 1 })
}

/**
 * Read the caller-selected output cap without pinning a historical adapter default.
 * @param header - latest recorded request, or no recorded request.
 * @returns the explicit output cap; undefined asks the destination adapter for its default.
 */
export function explicitRequestMaxTokens(header: EpochHeader | undefined): number | undefined {
  return header?.adapterDefaults?.maxTokens === true ? undefined : header?.config.maxTokens
}
