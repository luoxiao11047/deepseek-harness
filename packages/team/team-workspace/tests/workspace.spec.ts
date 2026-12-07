import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import { workspaceProjection } from '../src/projection.ts'
import { memberList, reviewRequest, review as reviewSchema } from '../src/schemas.ts'
import type { SessionEvent, SessionEventMap } from '@deepseek-ai/dsh-session'
import type { TeamMemberId, TeamReview } from '../src/types.ts'
import { zipSync, strToU8 } from 'fflate/browser'
import { importSkill } from '../src/skill-bundle.ts'
import { parseCapabilities, SKILL_BYTES, SKILL_FILES } from '../src/capabilities.ts'

const member = {
  id: 'one',
  name: 'One',
  role: 'design',
  instructions: 'Review requirements',
  model: { provider: 'mock', model: 'alpha' },
}

describe('team workspace roster', () => {
  it('bounds complete staged review payloads across their artifacts and reports', () => {
    const payload = { expectedRevision: 0, content: 'Architecture', stage: 'architecture',
      artifacts: ['product-architecture', 'project-architecture', 'technical-architecture'].map(kind => ({
        kind, memberId: 'one', title: kind, html: '<svg>Diagram</svg>',
      })) }
    expect(reviewRequest.safeParse(payload).success).toBe(true)
    expect(reviewRequest.safeParse({ ...payload, artifacts: payload.artifacts.map(artifact => ({
      ...artifact, html: 'x'.repeat(23000),
    })) }).success).toBe(false)
    const proposal = { content: '', stage: payload.stage, artifacts: payload.artifacts }
    proposal.content = 'x'.repeat(65536 - JSON.stringify(proposal).length)
    expect(reviewRequest.safeParse({ expectedRevision: 123, ...proposal }).success).toBe(true)
    expect(reviewSchema.safeParse({ ...proposal, revision: 100, status: 'pending' }).success).toBe(true)
    expect(reviewSchema.safeParse({ ...proposal, revision: 100, status: 'approved', feedback: 'x'.repeat(16384) }).success).toBe(true)
  })

  it('replays staged approvals identically from a checkpoint and rejects a legacy downgrade or altered decision evidence', () => {
    let state = workspaceProjection.init({ id: brandString<SessionId>('lead') }, SessionLogOffset(0))
    const events: SessionEvent[] = []
    const append = <K extends keyof SessionEventMap>(type: K, data: SessionEventMap[K]) => {
      const event = { type, data, seq: SessionSeq(events.length), time: 0 } as SessionEvent
      events.push(event)
      state = workspaceProjection.apply(state, event)
    }
    append('workspace-team/configure', { enabled: true, members: memberList.parse([member]) })
    append('workspace-team/delivery-workflow', { version: 1 })
    const architecture: TeamReview = { revision: 1, content: 'Architecture', status: 'pending', stage: 'architecture',
      artifacts: (['product-architecture', 'project-architecture', 'technical-architecture'] as const).map(kind => ({
        kind, memberId: brandString<TeamMemberId>('one'), title: kind, html: '<svg>Diagram</svg>',
      })) }
    append('workspace-team/review', architecture)
    append('workspace-team/review', { ...architecture, status: 'approved' })
    const checkpoint = workspaceProjection.stateSchema.parse(structuredClone(state))
    expect(workspaceProjection.stateSchema.safeParse({ ...checkpoint, view: { ...checkpoint.view,
      delivery: { version: 1, round: 1, architecture } } }).success).toBe(false)
    const prototype: TeamReview = { revision: 2, content: 'Prototype', status: 'pending', stage: 'prototype', baseRevision: 1,
      artifacts: [{ kind: 'prototype', memberId: brandString<TeamMemberId>('one'), title: 'App', html: '<html>App</html>' }] }
    append('workspace-team/review', prototype)
    append('workspace-team/review', { ...prototype, status: 'approved' })
    expect(state.view.delivery?.prototype?.revision).toBe(2)
    expect(events.slice(4).reduce(workspaceProjection.apply, checkpoint)).toEqual(state)
    const beforeFailure = state
    append('workspace-team/review', { revision: 3, content: 'Old approval', status: 'pending' })
    expect(state.view.failure).toContain('explicit review stage')
    expect(state.view.delivery).toEqual(beforeFailure.view.delivery)
    const pending = workspaceProjection.apply(beforeFailure, { type: 'workspace-team/review',
      seq: SessionSeq(6), time: 0, data: { ...prototype, revision: 3 } })
    const altered = workspaceProjection.apply(pending, { type: 'workspace-team/review', seq: SessionSeq(7), time: 0,
      data: { ...prototype, revision: 3, status: 'approved', artifacts: [{ ...prototype.artifacts![0]!, html: '<html>Different</html>' }] } })
    expect(altered.view.failure).toContain('Invalid requirements revision')
  })
  it('preserves independent context budgets and rejects malformed budget fields', () => {
    const configured = { ...member, model: { ...member.model, contextBudget: { contextWindow: 32000 } } }
    expect(memberList.parse([configured])).toEqual([configured])
    for (const contextBudget of [null, {}, { contextWindow: 0 }, { contextWindow: 1.5 },
      { contextWindow: Number.MAX_SAFE_INTEGER + 1 }, { contextWindow: 32000, extra: true }]) {
      expect(memberList.safeParse([{ ...member, model: { ...member.model, contextBudget } }]).success).toBe(false)
    }
  })

  it('accepts distinct people with the same role and independent models', () => {
    const other = { ...member, id: 'two', model: { provider: 'mock', model: 'beta' } }
    expect(memberList.parse([member, other])).toEqual([member, other])
    expect(memberList.safeParse([member, member]).success).toBe(false)
  })

  it('accepts member descriptions and private resource references without changing legacy rosters', () => {
    const configured = { ...member, description: 'Reviews designs', enabled: true,
      capabilities: { skills: [], mcp: [{ name: 'docs', enabled: true, transport: 'streamable-http',
        command: '', args: [], env: '{}', cwd: '', url: 'https://example.test/mcp',
        headers: '{"Authorization":"Bearer ${credential:DOCS_TOKEN}"}', timeoutMs: 1000 }] } }
    expect(memberList.parse([configured])).toEqual([configured])
    expect(memberList.parse([member])).toEqual([member])
  })

  it('starts without inherited approval or configured members', () => {
    const state = workspaceProjection.init({ id: brandString<SessionId>('lead') }, SessionLogOffset(3))
    expect(state.view).toEqual({ revision: 0, enabled: false, members: [] })
  })

  it('requires credential references for sensitive headers, environment variables and command arguments', () => {
    const server = { name: 'docs', enabled: true, transport: 'stdio', command: 'node', args: [],
      env: '{}', cwd: '', url: '', headers: '{}', timeoutMs: 1000 }
    for (const patch of [
      { headers: '{"Authorization":"Bearer plaintext"}' },
      { env: '{"SERVICE_API_KEY":"plaintext"}' },
      { args: ['--token', 'plaintext'] },
      { args: ['--password=plaintext'] },
      { transport: 'streamable-http', url: 'https://user:password@example.test/mcp' },
      { transport: 'streamable-http', url: 'https://example.test/mcp?token=plaintext' },
    ]) expect(() => parseCapabilities({ skills: [], mcp: [{ ...server, ...patch }] })).toThrow()
    expect(parseCapabilities({ skills: [], mcp: [{ ...server,
      args: ['--token', '${credential:MCP_TOKEN}'],
      env: '{"SERVICE_API_KEY":"${credential:MCP_TOKEN}"}',
    }] }).mcp).toHaveLength(1)
  })

  it('imports one confined skill directory with strict metadata and canonical base64', () => {
    const skill = importSkill('review.zip', zipSync({
      'review/SKILL.md': strToU8('---\nname: review\ndescription: Review designs\n---\nRead the brief.'),
      'review/references/guide.txt': strToU8('checklist'),
    }))
    expect(skill).toMatchObject({ name: 'review', description: 'Review designs', enabled: true })
    expect(Object.keys(skill.files)).toEqual(['SKILL.md', 'references/guide.txt'])
    expect(parseCapabilities({ skills: [skill], mcp: [] }).skills).toEqual([skill])
    expect(() => parseCapabilities({ skills: [{ ...skill, files: { ...skill.files, '../escape': 'YQ==' } }], mcp: [] })).toThrow()
    expect(() => parseCapabilities({ skills: [{ ...skill, files: { ...skill.files, 'invalid': 'YQ=' } }], mcp: [] })).toThrow()
    expect(() => parseCapabilities({ skills: [{ ...skill, name: 'other' }], mcp: [] })).toThrow()
  })

  it('rejects unsafe, ambiguous and oversized ZIPs before accepting their contents', () => {
    const header = strToU8('---\nname: review\ndescription: Review designs\n---\nRead the brief.')
    for (const files of [
      { 'SKILL.md': header, '../outside': strToU8('outside') },
      { 'review/SKILL.md': header, 'outside.txt': strToU8('outside') },
      { 'one/SKILL.md': header, 'two/SKILL.md': header },
      { 'SKILL.md': strToU8('---\nname: review\nname: review\ndescription: Duplicate YAML\n---\nBody') },
      { 'SKILL.md': header, huge: new Uint8Array(SKILL_BYTES) },
      { 'SKILL.md': header, ...Object.fromEntries(Array.from({ length: SKILL_FILES }, (_, i) => [`file-${i}`, strToU8('x')])) },
    ]) expect(() => importSkill('review.zip', zipSync(files))).toThrow()
  })
})
