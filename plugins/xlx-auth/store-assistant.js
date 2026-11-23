/** Resolve the OAuth account's business assistant and exact store selection before starting a child. */
import { z } from 'zod'
import { storeIds, storeKey } from './store-directory.js'
import { publicStoreReply } from './store-public-reply.js'

const role = z.enum(['store_manager', 'employee'])
const member = z.string().regex(/^(?!lead$)[a-z][a-z0-9-]{0,31}$/)
const maximumStores = 100
const pageSize = 20
const routeConfig = z.strictObject({
  store_manager: member.optional(),
  employee: member.optional(),
}).refine(config => !config.store_manager || config.store_manager !== config.employee)

/** Input accepted by the optional MCP store business tool. */
export const storeAssistantInput = z.strictObject({
  question: z.string().trim().min(1).max(12000).describe('The user’s store business question.'),
  role: role.optional().describe('Set only when the user selects a role from the returned choices.'),
  stores: z.union([storeIds, z.literal('all')]).optional()
    .describe('Explicit store IDs from the user’s selection, or all only when requested by the user.'),
  after: storeKey.optional().describe('Next cursor from a store selection page.'),
})

/**
 * Create the optional business entry point. Roles must grant their configured assistant directly.
 * @param {unknown} raw Role code to member ID mapping from the account configuration.
 * @param {object} deps Current account, directory and team service operations.
 * @returns {Function | undefined} Runs a selected assistant or returns the choices needed to proceed.
 */
export function createStoreAssistant(raw, { store, directory, getTeam }) {
  if (raw === undefined) return undefined
  const parsed = routeConfig.safeParse(raw)
  if (!parsed.success || !Object.keys(parsed.data).length) {
    throw new Error('xlx-auth: configure distinct assistant member IDs under storeAssistants')
  }
  const routes = Object.entries(parsed.data)
  return async (account, args, createSession, signal) => {
    const allowedRoles = () => store.businessRoles(account.id)
    const roleGrants = (grants, [code, memberId]) => grants.some(grant =>
      grant.code === code && grant.members?.includes(memberId))
    const grants = allowedRoles()
    const eligible = routes.filter(choice => roleGrants(grants, choice))
    const selected = args.role ? eligible.find(([code]) => code === args.role) : eligible.length === 1 ? eligible[0] : undefined
    if (!eligible.length || (args.role && !selected)) return { kind: 'assistant_forbidden' }
    const team = getTeam()
    if (!team) return { kind: 'assistant_unavailable' }
    const members = team.members()
    if (!selected) return {
      kind: 'select_role',
      choices: eligible.map(([code, memberId]) => ({ role: code, assistant: members.find(member => member.id === memberId)?.name ?? memberId })),
    }
    const [selectedRole, memberId] = selected
    const assistant = members.find(member => member.id === memberId && member.enabled)
    if (!assistant) return { kind: 'assistant_unavailable' }

    const all = args.stores === 'all'
    const explicit = Array.isArray(args.stores) ? [...new Set(args.stores)] : undefined
    const first = explicit ? [] : store.businessStores(account.id, '', all ? maximumStores + 1 : 2)
    if (!explicit && !first.length) return { kind: 'no_stores' }
    if (!explicit && (all ? first.length > maximumStores : first.length > 1)) {
      const rows = store.businessStores(account.id, args.after ?? '', pageSize + 1)
      const items = rows.slice(0, pageSize)
      return {
        kind: 'select_stores', reason: all ? 'selection_limit' : 'selection_required',
        items, next: rows.length > pageSize ? items.at(-1).storeId : null,
      }
    }
    const ids = explicit ?? first.map(item => item.storeId)
    const current = () => {
      if (!roleGrants(allowedRoles(), selected)) return 'assistant_forbidden'
      if (!store.canUseBusinessStores(account.id, ids)) return 'store_forbidden'
      if (getTeam() !== team || !team.members().some(member => member.id === memberId && member.enabled)) {
        return 'assistant_unavailable'
      }
      if (all || !explicit) {
        const latest = store.businessStores(account.id, '', ids.length + 1)
        if (latest.length !== ids.length || latest.some((item, index) => item.storeId !== ids[index])) return 'selection_changed'
      }
    }
    const before = current()
    if (before) return { kind: before }
    if (!directory) return { kind: 'directory_unavailable' }
    const data = await directory.verify(ids, signal)
    const afterDirectory = current()
    if (afterDirectory) return { kind: afterDirectory }
    if (data.error) return { kind: data.error === 'store-unavailable' ? 'store_unavailable' : 'directory_unavailable' }
    const stores = data.items.map(({ storeId, storeName, storeCode, address, operationStatus, storeType }) => ({
      storeId, storeName, storeCode, address, operationStatus, storeType,
    }))
    const { sessionId } = await createSession()
    const afterSession = current()
    if (afterSession) return { kind: afterSession }
    const complete = async routing => {
      if (routing.kind !== 'selected') return routing
      const beforeRun = current()
      if (beforeRun) return { kind: beforeRun }
      if (routing.memberId !== memberId) return { kind: 'assistant_forbidden' }
      const reply = await team.run({ sessionId, memberId, question: args.question, stores, signal })
      const afterReply = current()
      if (afterReply) return { kind: afterReply }
      if (!reply) return { kind: 'assistant_failed' }
      return { kind: 'completed', role: selectedRole, assistant: assistant.name, stores, text: publicStoreReply(reply) }
    }
    return team.route({ sessionId, question: args.question, candidates: [assistant], signal, complete, fixedMemberId: memberId })
  }
}
