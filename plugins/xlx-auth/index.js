/** Project account authentication and settings on the existing DSH listener. */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { openAuthStore } from './auth-store.js'
import { createAccountHttp } from './project-http.js'
import { accountBindings } from './permissions.js'
import { installOAuth } from './oauth.js'
import { createStoreDirectory } from './store-directory.js'
import { AUTHORIZATION_PATH } from './config.js'
import { registerAuthorizationAssets } from './authorization-page.js'
import { createStoreAssistant } from './store-assistant.js'
import { openStoreConversations } from './store-conversations.js'
import { createKnowledgeService } from './knowledge-service.js'
import { createWeKnoraClient } from './weknora.js'

export const name = 'xlx-auth'
export const inject = ['webServer', 'connection', 'remoteAccess', 'workspaceRegistry', 'typertGateway', 'credentials', 'sessionController']

/** Install account routes and scoped resource grants.
 * @param {object} ctx Plugin-owned Cordis context.
 * @param {{file: string, mcpResource?: string}} options Account config file and optional initial MCP resource URL.
 * @returns {Promise<void>} Resolves after account and OAuth routes are installed.
 */
export async function apply(ctx, options) {
  const config = JSON.parse(readFileSync(options.file, 'utf8'))
  if (!isAbsolute(config.database) || !isAbsolute(config.workspacesDirectory)
    || !/^[a-z][a-z0-9_-]{0,62}$/.test(config.bootstrapUser)) {
    throw new Error('xlx-auth: configure absolute database/workspacesDirectory paths and a canonical bootstrapUser')
  }
  if (Object.hasOwn(config, 'storeDirectory')) {
    throw new Error('xlx-auth: move storeDirectory fields into database.json in the plugin directory')
  }
  let directoryJson
  try {
    directoryJson = readFileSync(new URL('./database.json', import.meta.url), 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const directoryConfig = directoryJson === undefined ? undefined : JSON.parse(directoryJson)
  const storeDirectory = createStoreDirectory(directoryConfig, ref => ctx.credentials.resolve(ref))
  await mkdir(dirname(config.database), { recursive: true })
  const store = await openAuthStore(config)
  const knowledge = createKnowledgeService(store, createWeKnoraClient(ref => ctx.credentials.resolve(ref)))
  ctx.effect(() => () => store.close(), 'xlx-auth: authorization database')
  const peers = new Map()
  const provisioning = new Map()
  const applyWorkspaceNickname = async ({ workspaceId, directory, nickname }) => {
    const workspace = ctx.workspaceRegistry.get(workspaceId)
    if (workspace?.path === directory && workspace.title !== nickname) await workspace.setTitle(nickname)
  }
  const refreshWorkspaceNickname = async userId => {
    const assignment = store.workspaceNickname(userId)
    if (assignment) await applyWorkspaceNickname(assignment)
  }
  const syncWorkspaceNickname = async userId => {
    await provisioning.get(userId)
    await refreshWorkspaceNickname(userId)
  }
  for (let afterUserId = 0; ;) {
    const assignments = store.workspaceNicknames(afterUserId)
    const last = assignments.at(-1)
    if (!last) break
    await Promise.all(assignments.map(applyWorkspaceNickname))
    afterUserId = last.userId
  }
  const provisionWorkspace = async user => {
    if (provisioning.has(user.id)) return provisioning.get(user.id)
    const work = (async () => {
      const existing = store.workspace(user.id)
      if (!existing || !ctx.workspaceRegistry.get(existing.id)) {
        const directory = join(config.workspacesDirectory, String(user.id))
        await mkdir(directory, { recursive: true })
        const workspace = await ctx.workspaceRegistry.create(directory, user.nickname)
        store.assignWorkspace(user.id, workspace.id, workspace.path)
      }
      await refreshWorkspaceNickname(user.id)
    })()
    provisioning.set(user.id, work)
    try { await work } finally { provisioning.delete(user.id) }
  }
  const revoke = async () => {
    ctx.remoteAccess.invalidate()
    const retired = []
    for (const [token, record] of peers) {
      if (store.lookup(token, record.audience)?.manageAccounts) continue
      peers.delete(token)
      clearTimeout(record.timer)
      retired.push(record.peer.dispose())
    }
    await Promise.all(retired)
  }
  let oauth
  let teamCatalog
  let storeTeam
  const storeBusiness = createStoreAssistant(config.storeAssistants, {
    store, directory: storeDirectory, getTeam: () => storeTeam,
  })
  const conversations = storeBusiness && openStoreConversations(
    config.database + '.store-conversations.sqlite', store, id => ctx.sessionController.resolveAgent(id),
  )
  if (conversations) ctx.effect(() => () => conversations.close(), 'xlx-auth: MCP store conversations')
  const runStoreAssistant = conversations && ((account, args, create, signal) =>
    conversations.run(account, create, open => storeBusiness(account, args, open, signal)))
  const http = createAccountHttp({
    store, revoke, syncWorkspaceNickname, storeDirectory, knowledge, secure: ctx.webServer.protocol === 'https:',
    acceptsOAuthLogin: (audience, requestId) => oauth?.acceptsLogin(audience, requestId) ?? false,
    teamMembers: () => teamCatalog?.() ?? [],
  })
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/_xlx', auth: 'anonymous', handler: http.handle }), 'xlx-auth: account routes')
  for (const path of [AUTHORIZATION_PATH, AUTHORIZATION_PATH.slice(0, -1)]) {
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path, auth: 'anonymous', handler: http.handle }), 'xlx-auth: authorization login')
  }
  ctx.effect(() => registerAuthorizationAssets(ctx.webServer), 'xlx-auth: authorization page assets')
  ctx.on('session/created', session => {
    store.recordSession(session.header)
    ctx.remoteAccess.invalidate()
  })
  const admit = request => {
    const { token, audience, user } = http.identity(request)
    if (!user) return { rejection: 401 }
    if (!user.manageAccounts) return { rejection: 403 }
    let record = peers.get(token)
    if (!record) {
      const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
      const timer = setTimeout(() => {
        peers.delete(token)
        void peer.dispose().catch(error => ctx.logger.error('xlx-auth: account connection cleanup failed', error))
      }, Math.max(1, user.expiresAt - Date.now()))
      timer.unref()
      record = { peer, audience, timer }
      peers.set(token, record)
    }
    return { peer: record.peer }
  }
  ctx.effect(() => ctx.connection.registerBrowserAuthentication({
    admit,
    authorizeIndex(request, response) {
      if (http.identity(request).user?.manageAccounts) return true
      response.writeHead(303, { location: '/_xlx/login', 'cache-control': 'no-store' })
      response.end()
      return false
    },
  }), 'xlx-auth: project login')
  ctx.effect(() => async () => {
    await http.close()
    await Promise.allSettled(provisioning.values())
    for (const record of peers.values()) clearTimeout(record.timer)
    await Promise.all([...peers.values()].map(record => record.peer.dispose()))
    peers.clear()
  }, 'xlx-auth: login lifetimes')
  const accounts = {
    database: config.database,
    registerTeamCatalog(read) {
      if (teamCatalog) throw new Error('xlx-auth: team catalog is already registered')
      teamCatalog = read
      return () => { teamCatalog = undefined }
    },
    registerStoreTeam(team) {
      if (storeTeam) throw new Error('xlx-auth: a store assistant runner is already registered')
      storeTeam = team
      return () => { storeTeam = undefined }
    },
    isStoreAssistant: id => Object.values(config.storeAssistants ?? {}).includes(id),
    canUseStoreAssistant: (sessionId, memberId) => Object.entries(config.storeAssistants ?? {}).some(([code, id]) =>
      id === memberId && store.sessionHasBusinessRole(sessionId, code, id)),
    runStoreAssistant,
    async enableMcpTeam(account, sessionId, expiresAt, signal) {
      const team = ctx.get('agentTeams')
      if (!team) return
      const requireOwner = () => {
        signal.throwIfAborted()
        const current = store.enabledHarnessAccount(account.username)
        if (Date.now() >= expiresAt || current?.id !== account.id || !current.hasMcpStoreAccess || store.sessionUserId(sessionId) !== account.id) {
          throw new Error('MCP session permission is no longer valid')
        }
      }
      requireOwner()
      const found = await ctx.sessionController.resolveAgent(sessionId)
      if ('error' in found) throw found.error
      requireOwner()
      await team.enableByDefault(found.agent, signal)
    },
    teamMemberIdsForSession: id => {
      const granted = store.teamMemberIdsForSession(id)
      const reserved = Object.values(config.storeAssistants ?? {})
      if (!reserved.length) return granted
      const memberIds = granted ?? teamCatalog?.().map(member => member.id) ?? []
      return new Set([...memberIds].filter(memberId => !reserved.includes(memberId)))
    },
    canAccessStores: (id, storeIds) => store.canAccessStores(id, storeIds),
    storesForSession: (id, after) => store.storesForSession(id, after),
    knowledge,
    hasStoreKnowledge: () => Boolean(knowledge.state()),
    searchStoreKnowledge: (sessionId, memberId, storeIds, query, signal) => {
      const userId = store.sessionUserId(sessionId)
      return knowledge.execute(userId, 'search', { query }, signal,
        () => accounts.canUseStoreAssistant(sessionId, memberId) && store.canUseBusinessStores(userId, storeIds))
    },
    browserAccess(request) {
      const { audience, token, user } = http.identity(request)
      return {
        audience,
        signedIn: Boolean(user),
        manageAccounts: Boolean(user?.manageAccounts),
        ...(user?.useHarness && {
          account: { id: user.id, username: user.username },
          nickname: user.nickname,
          loginId: createHash('sha256').update(token).digest('base64url'),
        }),
      }
    },
    enabledHarnessAccount: username => store.enabledHarnessAccount(username),
    oauthAccountKey: id => store.oauthAccountKey(id),
    workspace: id => store.workspace(id),
    bindings: user => accountBindings(store, user),
    provisionWorkspace,
  }
  oauth = await installOAuth(ctx, accounts, options.mcpResource)
  ctx.provide('xlxProjectAccounts', accounts)
}
