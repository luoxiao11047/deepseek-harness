/** Check current account grants before returning any WeKnora content. */
import { z } from 'zod'
import { knowledgeSource } from './knowledge-store.js'

export const libraryId = z.string().regex(/^[a-f0-9]{64}$/)
export const knowledgeId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const page = z.number().int().min(1).max(50).default(1)
const size = 20
export const knowledgeTools = [
  { name: 'knowledge_libraries', description: 'List authorized WeKnora libraries and their search permissions.',
    schema: z.strictObject({ page }), action: 'list' },
  { name: 'knowledge_documents', description: 'List documents in an authorized knowledge library.',
    schema: z.strictObject({ libraryId, page }), action: 'documents' },
  { name: 'knowledge_preview', description: 'Read a document preview using its authorized library and document IDs.',
    schema: z.strictObject({ libraryId, knowledgeId }), action: 'preview' },
  { name: 'knowledge_search', description: 'Search authorized WeKnora libraries and return cited passages.',
    schema: z.strictObject({ libraryId: libraryId.optional(), query: z.string().trim().min(1).max(2000) }), action: 'search' },
]

const remoteLibrary = z.object({ id: knowledgeId, name: z.string().min(1).max(300) })
const remoteDocument = z.object({
  id: knowledgeId, knowledge_base_id: knowledgeId, title: z.string().nullish(), file_name: z.string().nullish(),
})
const hit = z.object({
  knowledge_base_id: knowledgeId, knowledge_id: knowledgeId, knowledge_title: z.string().nullish(), content: z.string(),
})
const limited = (value, length = 300) => (value ?? '').slice(0, length)
const viewLibrary = ({ id, name, canSearch }) => ({ id, name, canSearch: Boolean(canSearch) })
const viewDocument = ({ id, title, file_name }) => ({ id, title: limited(title || file_name) })
const unavailable = { kind: 'knowledge_unavailable' }
const forbidden = { kind: 'knowledge_forbidden', message: '无授权知识库' }

/** Construct catalog synchronization and scoped read operations for one DSH profile. */
export function createKnowledgeService(store, upstream) {
  const catalog = store.knowledge
  let syncing = false
  const state = () => {
    const settings = catalog.connection()
    return settings && { settings, source: knowledgeSource(settings), revision: JSON.stringify(settings) }
  }
  return {
    state,
    async sync(signal, authorized) {
      const current = state()
      if (!current) return 'knowledge-unconfigured'
      if (syncing) return 'knowledge-sync-in-progress'
      syncing = true
      try {
        const response = await upstream(current.settings, 'knowledge-bases', signal)
        const libraries = z.array(remoteLibrary).max(1000).parse(response.data)
        if ((response.total !== undefined && response.total !== libraries.length) ||
          new Set(libraries.map(item => item.id)).size !== libraries.length) return 'knowledge-invalid-catalog'
        signal.throwIfAborted()
        if (!authorized()) return 'forbidden'
        if (state()?.revision !== current.revision) return 'knowledge-settings-changed'
        catalog.sync(current.source, libraries)
        return libraries.length
      } catch (error) {
        signal.throwIfAborted()
        return error.message === 'knowledge-credential-missing' ? error.message : 'knowledge-upstream-unavailable'
      } finally { syncing = false }
    },
    async execute(userId, action, args, signal, checkRole = () => true) {
      const connection = state()
      if (!connection) return unavailable
      if (!userId || !checkRole()) return forbidden
      const visible = () => catalog.allowed(userId, connection.source)
      const list = visible()
      if (action === 'list') return {
        kind: 'completed', items: list.slice((args.page - 1) * size, args.page * size).map(viewLibrary),
        hasMore: list.length > args.page * size,
      }
      const canSearch = action === 'search'
      const candidates = list.filter(item =>
        (!args.libraryId || item.id === args.libraryId) && (!canSearch || item.canSearch))
      if (!candidates.length) return forbidden
      const up = (path, body, text) => upstream(connection.settings, path, signal, body, text)
      const fresh = () => {
        if (!checkRole() || state()?.revision !== connection.revision) return false
        const now = new Map(visible().map(item => [item.id, item]))
        return candidates.every(item => {
          const current = now.get(item.id)
          return current && current.remoteId === item.remoteId && (!canSearch || current.canSearch)
        })
      }
      try {
        const [library] = candidates
        let result
        if (action === 'documents') {
          const params = new URLSearchParams({page: String(args.page), page_size: String(size)})
          const response = await up(`knowledge-bases/${library.remoteId}/knowledge?${params}`)
          const docs = z.array(remoteDocument).max(size).parse(response.data)
          if (docs.some(doc => doc.knowledge_base_id !== library.remoteId)) return unavailable
          result = { items: docs.map(viewDocument), hasMore: typeof response.total === 'number' && response.total > args.page * size }
        } else if (action === 'preview') {
          const readDocument = async () => remoteDocument.parse((await up(`knowledge/${args.knowledgeId}`)).data)
          const belongs = doc => doc.id === args.knowledgeId && doc.knowledge_base_id === library.remoteId
          const doc = await readDocument()
          if (!belongs(doc) || !fresh()) return forbidden
          const content = await up(`knowledge/${doc.id}/preview`, undefined, true)
          if (!belongs(await readDocument())) return forbidden
          result = { ...viewDocument(doc), content: limited(content, 12000), truncated: content.length > 12000 }
        } else if (action === 'search') {
          if (candidates.length > 100) return { kind: 'select_library' }
          const lookup = new Map(candidates.map(item => [item.remoteId, item]))
          const response = await up('knowledge-search?resource_urls=handle', {
            query: args.query, knowledge_base_ids: [...lookup.keys()], match_count: 8,
          })
          const hits = z.array(hit).max(200).parse(response.data)
          if (hits.some(item => !lookup.has(item.knowledge_base_id))) return unavailable
          result = { items: hits.slice(0, 8).map(item => ({
            libraryId: lookup.get(item.knowledge_base_id).id, library: lookup.get(item.knowledge_base_id).name,
            knowledgeId: item.knowledge_id, title: limited(item.knowledge_title), content: limited(item.content, 1600),
          })) }
        } else return unavailable
        signal.throwIfAborted()
        return fresh() ? { kind: 'completed', ...result } : forbidden
      } catch {
        signal.throwIfAborted()
        return unavailable
      }
    },
  }
}
