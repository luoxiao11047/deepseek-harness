/** Durable private resource admission and child-scoped provider lifetimes. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import * as SkillFilesystem from '@deepseek-ai/dsh-skill-filesystem'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { decodeSkillFile, memberCapabilitiesSchema, parseCapabilities, parseStringMap } from './capabilities.ts'
import type { TeamMemberConfig, TeamMemberId } from './types.ts'
import type { WorkspaceState } from './projection.ts'

/** Newly admitted member Sessions require a durable private-resource record. */
export const MEMBER_SESSION_PREFIX = 'role-team-member-'

const acceptedSchema = z.strictObject({
  memberId: z.string().min(1).max(128).transform(brandString<TeamMemberId>),
  capabilities: memberCapabilitiesSchema,
})
const specification = defineDomain({
  name: 'team_member_capabilities', version: 1, layout: 'per-record',
  tables: { members: domainTable<SessionId, z.output<typeof acceptedSchema>>(acceptedSchema) },
})

/** Workspace-owned admission and shutdown of private member providers. */
export interface MemberRuntime {
  /** Stop and drain startup, admission and provider work before releasing storage. */
  dispose(): Promise<void>
  /**
   * Save resources before creating a member conversation; existing conversations retain their accepted snapshot.
   * @param sessionId - Reserved member conversation identity.
   * @param member - Validated member configuration.
   * @returns Completion after durable admission or a visible failure.
   */
  admit(sessionId: SessionId, member: TeamMemberConfig): Promise<void>
}

/**
 * Open accepted snapshots and install the awaited child startup listener.
 * @param ctx - Owning workspace plugin context; disposal closes every mounted provider after member work settles.
 * @param projection - Registered recovery state containing the child's accepted resource marker.
 * @returns Admission method that durably saves a snapshot before initial child creation.
 */
export const createMemberRuntime = async (ctx: Context, projection: ProjectionHandle<WorkspaceState>): Promise<MemberRuntime> => {
  const lifetime = new AbortController()
  const startups = new Set<Promise<void>>()
  const admissions = new Set<Promise<void>>()
  const mounts = new Set<Fiber>()
  const members = new Set<Agent>()
  let closing: Promise<void> | undefined
  const dispose = (): Promise<void> => {
    lifetime.abort()
    return closing ??= (async () => {
      await Promise.allSettled([...startups, ...admissions])
      for (const agent of members) agent.cancel({ kind: 'disposed' }, { keepInbox: true })
      await Promise.all([...members].map(agent => agent.whenIdle()))
      for (const fiber of mounts) await fiber.dispose()
      mounts.clear()
      members.clear()
    })()
  }
  const track = (operations: Set<Promise<void>>, action: () => Promise<void>): Promise<void> => {
    const pending = Promise.resolve().then(() => {
      lifetime.signal.throwIfAborted()
      return action()
    })
    operations.add(pending)
    void pending.then(() => { operations.delete(pending) }, () => { operations.delete(pending) })
    return pending
  }
  let domain: Domain<typeof specification> | undefined
  await ctx.effect(async () => {
    const opened = await ctx.storageDomain.open(specification)
    domain = opened
    return async () => {
      await dispose()
      await opened.close()
    }
  })
  lifetime.signal.throwIfAborted()
  if (domain === undefined) throw new HarnessError('Member resource storage did not open', 'TEAM_WORKSPACE_CAPABILITIES_UNAVAILABLE')
  const table = domain.table('members')
  ctx.on('agent/created', async ({ agent, signal }) => {
    await track(startups, async () => {
      const active = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
      active.throwIfAborted()
      const state = projection.stateOf(agent.session)
      if (state.view.failure)
        throw new HarnessError('The member resource history is invalid; inspect the conversation before continuing', 'TEAM_WORKSPACE_CAPABILITIES_INVALID')
      const marker = state.acceptedCapabilities?.sessionId === agent.id ? state.acceptedCapabilities : undefined
      const accepted = table.get(agent.id)
      if (!accepted) {
        if (agent.id.startsWith(MEMBER_SESSION_PREFIX) || marker)
          throw new HarnessError('Member resources are missing; restore this profile\'s member capability storage before continuing', 'TEAM_WORKSPACE_CAPABILITIES_MISSING')
        return
      }
      const capabilities = parseCapabilities(accepted.capabilities)
      if (marker &&
      (!isDeepStrictEqual(marker.capabilities, capabilities) || marker.memberId !== accepted.memberId))
        throw new HarnessError('The stored member resources differ from the accepted conversation snapshot', 'TEAM_WORKSPACE_CAPABILITIES_CONFLICT')
      active.throwIfAborted()
      if (!marker) {
        agent.session.append('workspace-team/capabilities', { memberId: accepted.memberId, capabilities, sessionId: agent.id })
        if (!(await ctx.sessions.flush(agent.session)))
          throw new HarnessError('Member resources could not be saved in the conversation', 'TEAM_WORKSPACE_CAPABILITIES_NOT_DURABLE')
      }
      active.throwIfAborted()
      const skills = capabilities.skills.filter(skill => skill.enabled)
      const servers = capabilities.mcp.filter(server => server.enabled)
      if (!skills.length && !servers.length) return
      if ((skills.length && !agent.ctx.get('skills')) || (servers.length && !agent.ctx.get('tools')))
        throw new HarnessError('Required skill or tool service is unavailable for this member', 'TEAM_WORKSPACE_CAPABILITIES_UNAVAILABLE')
      const fiber = agent.ctx.plugin({
        name: 'team-member-resources',
        apply: async (child: Context) => {
          if (skills.length) {
            let root = ''
            await child.effect(async () => {
              root = await mkdtemp(join(tmpdir(), 'dsh-team-member-'))
              return () => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
            })
            for (const skill of skills) {
              for (const [path, content] of Object.entries(skill.files)) {
                active.throwIfAborted()
                const target = join(root, skill.name, ...path.split('/'))
                await mkdir(dirname(target), { recursive: true, mode: 0o700 })
                await writeFile(target, decodeSkillFile(content), { mode: 0o600 })
              }
            }
            active.throwIfAborted()
            await child.plugin(SkillFilesystem, {
              providerName: 'team-member', includeDefaultRoots: false, customSkillDirs: [root], watch: false,
            })
          }
          for (const server of servers) {
            active.throwIfAborted()
            const common = {
              serverName: server.name, expandTemplates: true, failOnStartupError: true,
              startupTimeoutMs: server.timeoutMs, toolCallTimeoutMs: server.timeoutMs,
            }
            await child.plugin(McpClient, server.transport === 'stdio'
              ? { ...common, transport: 'stdio', command: server.command, args: server.args,
                env: parseStringMap(server.env), cwd: server.cwd }
              : { ...common, transport: 'streamable-http', url: server.url, headers: parseStringMap(server.headers) })
          }
          active.throwIfAborted()
        },
      })
      mounts.add(fiber)
      members.add(agent)
      agent.ctx.effect(() => () => { mounts.delete(fiber); members.delete(agent) })
      let cancelled: Promise<void> | undefined
      const cancel = () => {
        cancelled = fiber.dispose()
        void cancelled.catch((error: unknown) => {
          ctx.logger.error(new HarnessError('Member resources could not finish cancellation',
            'TEAM_WORKSPACE_CAPABILITIES_CLEANUP_FAILED', { cause: error }))
        })
      }
      active.addEventListener('abort', cancel, { once: true })
      try {
        active.throwIfAborted()
        await fiber
        active.throwIfAborted()
      } catch (cause) {
        await fiber.dispose()
        mounts.delete(fiber)
        members.delete(agent)
        throw new HarnessError('Member skills or MCP failed to initialize; check the configured resources and credentials', 'TEAM_WORKSPACE_CAPABILITIES_START_FAILED', { cause })
      } finally {
        active.removeEventListener('abort', cancel)
        await cancelled
      }
    })
  })
  return {
    /** Stop startup and admission before the workspace waits for dispatch completion. */
    dispose,
    /** Save a new member snapshot; existing child conversations retain the accepted resources. */
    admit: (sessionId: SessionId, member: TeamMemberConfig): Promise<void> => track(admissions, async () => {
      const saved = table.get(sessionId)
      const persisted = await ctx.sessionPersistence.stat(sessionId)
      lifetime.signal.throwIfAborted()
      if (persisted) {
        if (!saved && sessionId.startsWith(MEMBER_SESSION_PREFIX))
          throw new HarnessError('The accepted member resource snapshot is missing', 'TEAM_WORKSPACE_CAPABILITIES_MISSING')
        return
      }
      await table.put(sessionId, { memberId: member.id,
        capabilities: parseCapabilities(member.capabilities ?? { skills: [], mcp: [] }) })
      lifetime.signal.throwIfAborted()
    }),
  }
}
