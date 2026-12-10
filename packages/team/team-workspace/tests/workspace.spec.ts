import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import { parseWorkflow, routeWorkflow, workflowXml } from '../src/workflow.ts'
import type { TeamWorkflowGraph, TeamWorkflowInstanceId, TeamWorkflowInstance } from '../src/types.ts'
import { workspaceProjection } from '../src/projection.ts'
import * as workspaceClient from '../src/profile-composition.ts'
import * as workspaceSchemas from '../src/schemas.ts'
import { configureRequest, memberList, profileSettings, retireWorkflowTask, reviewRequest, review as reviewSchema } from '../src/schemas.ts'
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
  describe('company profile composition', () => {
    const department = { id: 'conservation', name: 'Conservation', responsibilities: 'Care for the collection' }
    const employee = { ...member, departmentId: department.id }
    const template = { id: 'object-intake', name: 'Object intake', version: 3, xml: '<process />' }
    const author = { enabled: true, members: [employee], departments: [department], templates: [template] }
    const server = { name: 'catalog', enabled: true, transport: 'stdio' as const, command: 'catalog',
      args: ['inspect'], env: '{}', cwd: '', url: '', headers: '{}', timeoutMs: 1000 }
    const skill = importSkill('catalog.zip', zipSync({
      'SKILL.md': strToU8('---\nname: catalog\ndescription: Catalog collections\n---\nInspect the item.'),
    }))

    it('keeps legacy values and omitted optional fields', () => {
      for (const value of [{ enabled: true, members: [member] }, author, {
        ...author, manager: {}, members: [{ ...employee, enabled: false, capabilities: { skills: [], mcp: [] } }],
      }]) {
        const legacy = profileSettings.parse(value)
        expect(workspaceClient.resolveTeamProfile(legacy)).toStrictEqual(legacy)
      }
    })

    it('normalizes empty global fields without changing explicit configuration semantics', () => {
      const raw = workspaceSchemas.companyProfileSettings.parse({ enabled: true, members: [member],
        company: { instructions: 'Company guidance' }, manager: {}, departments: [], templates: [] })
      const defaults = workspaceClient.normalizeTeamProfileDefaults(raw)
      expect(defaults).not.toHaveProperty('manager')
      expect(defaults).not.toHaveProperty('departments')
      expect(defaults).not.toHaveProperty('templates')
      expect(defaults.company).toEqual(raw.company)
      expect(raw.departments).toEqual([])
      expect(workspaceClient.resolveTeamProfile(raw).departments).toEqual([])
      expect(workspaceClient.resolveTeamProfile(defaults)).not.toHaveProperty('departments')
    })

    it('orders instructions by company, department and employee while preserving individual model settings', () => {
      const model = { provider: 'mock', model: 'beta', reasoningEffort: 'high', contextBudget: { contextWindow: 65536 } }
      const configured = workspaceSchemas.companyProfileSettings.parse({
        ...author, manager: { name: 'Curator', instructions: 'Report decisions' },
        members: [{ ...employee, instructions: 'Document condition', model }],
        company: { instructions: 'Preserve originals', knowledge: 'Read the collections handbook' },
        departmentProfiles: [{ departmentId: department.id, instructions: 'Inspect under neutral light',
          knowledge: 'Consult the conservation manual', acceptanceCriteria: 'Attach condition photographs',
          workflows: [{ templateId: template.id, version: template.version }] }],
      })
      const result = workspaceClient.resolveTeamProfile(configured)
      expect(result.manager?.name).toBe('Curator')
      expect(result.manager?.instructions).toMatch(/Preserve originals[\s\S]*Read the collections handbook[\s\S]*Report decisions/)
      expect(result.members[0]?.model).toEqual(model)
      expect(result.members[0]?.instructions).toBe(
        'Preserve originals\n\nCompany knowledge:\nRead the collections handbook\n\nInspect under neutral light\n\n' +
        'Department knowledge:\nConsult the conservation manual\n\nDocument condition',
      )
      expect(result.departments?.[0]).toMatchObject({ id: department.id, name: department.name })
      expect(result.departments?.[0]?.responsibilities)
        .toMatch(/Care for the collection[\s\S]*Attach condition photographs[\s\S]*object-intake[^\n]*3/)
      expect(result.members[0]?.instructions).not.toContain('Attach condition photographs')
      expect(result.departments?.[0]?.responsibilities).not.toContain('Inspect under neutral light')
      expect(result).not.toHaveProperty('company')
      expect(result).not.toHaveProperty('departmentProfiles')
      expect(result.members[0]?.model).not.toBe(configured.members[0]?.model)
      expect(result.members[0]?.model.contextBudget).not.toBe(configured.members[0]?.model.contextBudget)
      expect(result.templates?.[0]).not.toBe(configured.templates?.[0])
    })

    it('overlays same-name private resources and keeps disabled entries disabled', () => {
      const personal = { skills: [{ ...skill, enabled: false }], mcp: [{ ...server, enabled: false, command: '' }] }
      const inherited = { skills: [skill], mcp: [server, { ...server, name: 'archive' }] }
      const input = workspaceSchemas.companyProfileSettings.parse({
        ...author, members: [{ ...employee, capabilities: personal }, { ...employee, id: 'two' }, { ...employee, id: 'three' }],
        departmentProfiles: [{ departmentId: department.id, capabilities: inherited }],
      })
      const [first, second, third] = workspaceClient.resolveTeamProfile(input).members
      expect(first?.capabilities).toEqual({ skills: personal.skills, mcp: [personal.mcp[0], inherited.mcp[1]] })
      expect(second?.capabilities).toEqual(inherited)
      expect(third?.capabilities).toEqual(inherited)
      expect(second?.capabilities?.skills[0]?.files).not.toBe(third?.capabilities?.skills[0]?.files)
      expect(second?.capabilities?.mcp[0]?.args).not.toBe(third?.capabilities?.mcp[0]?.args)
      expect(second?.capabilities?.skills[0]?.files).not.toBe(input.departmentProfiles?.[0]?.capabilities?.skills[0]?.files)
      expect(second?.capabilities?.mcp[0]?.args).not.toBe(input.departmentProfiles?.[0]?.capabilities?.mcp[0]?.args)
    })

    it('keeps each department’s private resources and specialist guidance within its membership', () => {
      const other = { id: 'exhibitions', name: 'Exhibitions', responsibilities: 'Plan exhibitions' }
      const input = workspaceSchemas.companyProfileSettings.parse({
        ...author, company: { instructions: 'Preserve originals' }, departments: [department, other],
        members: [employee, { ...member, id: 'two', departmentId: other.id }, { ...member, id: 'three' }],
        departmentProfiles: [{ departmentId: department.id, capabilities: { skills: [skill], mcp: [server] },
          instructions: 'Inspect under neutral light' }],
      })
      const { manager, members, departments } = workspaceClient.resolveTeamProfile(input)
      expect(manager).toEqual({ instructions: 'Preserve originals' })
      expect(departments).toEqual([department, other])
      expect(members[0]?.instructions).toContain('Inspect under neutral light')
      expect(members[0]?.capabilities).toEqual({ skills: [skill], mcp: [server] })
      expect(members.slice(1)).toEqual(input.members.slice(1).map(row => ({
        ...row, instructions: 'Preserve originals\n\nReview requirements',
      })))
    })

    it('validates department profiles and exact template references before accepting author data', () => {
      const valid = { departmentId: department.id, workflows: [{ templateId: template.id, version: template.version }] }
      for (const departmentProfiles of [
        [valid, valid], [{ ...valid, departmentId: 'missing' }], [{ ...valid, workflows: [...valid.workflows, ...valid.workflows] }],
        [{ ...valid, workflows: [{ templateId: template.id, version: template.version - 1 }] }],
        [{ ...valid, workflows: [{ templateId: 'missing', version: template.version }] }],
      ]) {
        expect(workspaceSchemas.companyProfileSettings.safeParse({ ...author, departmentProfiles }).success).toBe(false)
        expect(configureRequest.safeParse({ ...author, departmentProfiles, expectedRevision: 2 }).success).toBe(false)
      }
      const configured = { ...author, company: { instructions: 'Preserve originals' }, departmentProfiles: [valid] }
      expect(configureRequest.safeParse({ ...configured, expectedRevision: 2 }).success).toBe(true)
      expect(profileSettings.safeParse(configured).success).toBe(false)
      expect(configureRequest.safeParse({ ...author, expectedRevision: 2,
        departments: [{ ...department, capabilities: { skills: [], mcp: [server] } }] }).success).toBe(false)
    })

    it('enforces the existing text limits on the effective manager, department and employees', () => {
      const longText = 'x'.repeat(16384)
      const cases = [
        { ...author, members: [], manager: { instructions: longText }, company: { instructions: 'Company' } },
        { ...author, members: [{ ...employee, instructions: longText }], company: { instructions: 'Company' } },
        { ...author, departments: [{ ...department, responsibilities: longText }],
          departmentProfiles: [{ departmentId: department.id, acceptanceCriteria: 'Photographs' }] },
      ]
      for (const candidate of cases) {
        const input = workspaceSchemas.companyProfileSettings.parse(candidate)
        expect(() => workspaceClient.resolveTeamProfile(input)).toThrow('16384')
      }
    })

    it('checks the effective resource budget after applying same-name overrides', () => {
      const mcp = Array.from({ length: 128 }, (_, index) => ({ ...server, name: `catalog-${index}` }))
      const input = workspaceSchemas.companyProfileSettings.parse({
        ...author, departmentProfiles: [{ departmentId: department.id, capabilities: { skills: [], mcp } }],
        members: [{ ...employee, capabilities: { skills: [], mcp: [{ ...server, name: 'catalog-0', enabled: false }] } }],
      })
      expect(workspaceClient.resolveTeamProfile(input).members[0]?.capabilities?.mcp).toHaveLength(128)
      const oversized = { ...input, members: input.members.map(row => ({ ...row, capabilities: { skills: [], mcp: [server] } })) }
      expect(() => workspaceClient.resolveTeamProfile(oversized)).toThrow('128')
    })
  })

  it('publishes accepted current workflow task links without storing them in checkpoints', () => {
    const id = brandString<TeamWorkflowInstanceId>('11111111-1111-4111-8111-111111111111')
    const other = brandString<TeamWorkflowInstanceId>('22222222-2222-4222-8222-222222222222')
    const graph: TeamWorkflowGraph = { nodes: [{ id: 'start', kind: 'start', name: 'Start' },
      { id: 'work', kind: 'agent', name: 'Work' }, { id: 'end', kind: 'end', name: 'End' }],
    edges: [{ id: 'a', from: 'start', to: 'work' }, { id: 'b', from: 'work', to: 'end' }] }
    let state = workspaceProjection.init({ id: brandString<SessionId>('lead') }, SessionLogOffset(0))
    const events: SessionEvent[] = []
    const append = <K extends keyof SessionEventMap>(type: K, data: SessionEventMap[K]) => {
      const event = { type, data, seq: SessionSeq(events.length), time: 0 } as SessionEvent
      events.push(event)
      state = workspaceProjection.apply(state, event)
      return events.length
    }
    expect(workspaceProjection.wire.view(state)).not.toHaveProperty('workflowAssignments')
    append('workspace-team/configure', { enabled: true, members: memberList.parse([member]) })
    const process: TeamWorkflowInstance = { id, template: { id: 'flow', name: 'Flow', version: 1, xml: workflowXml(graph) },
      graph, status: 'proposed', attempt: 1, data: {}, nodes: graph.nodes.map(node => ({ nodeId: node.id, status: 'waiting' })) }
    append('workspace-team/process', process)
    append('workspace-team/process', { ...process, status: 'running', reviewRevision: 1 })
    const checkpointOffset = append('workspace-team/process', { ...process, status: 'returned', attempt: 2, reviewRevision: 1 })
    const checkpoint = workspaceProjection.stateSchema.parse(structuredClone(state))
    for (const [requestId, status, instanceId] of [['parent', 'accepted', id], ['child', 'accepted', id],
      ['other', 'accepted', other], ['uncertain', 'uncertain', id], ['retired', 'released', id]] as const) {
      const taskId = brandString<import('@deepseek-ai/dsh-agent-team/types').TeamTaskId>(requestId)
      append('workspace-team/assignment', { status, sessionId: brandString<SessionId>('member-session'), taskId,
        request: { memberId: brandString<TeamMemberId>('one'), requestId, phase: 'execution', subject: 'Work', description: 'Work',
          workflow: { instanceId, nodeId: 'work', attempt: 1 },
          ...requestId === 'child' ? { parentTaskId: brandString<typeof taskId>('parent') } : {} } })
    }
    expect(state.view.failure).toBeUndefined()
    const view = workspaceProjection.wire.view(state)
    expect(view.workflowAssignments).toEqual([
      { memberId: 'one', sessionId: 'member-session', taskId: 'parent', attempt: 1 },
      { memberId: 'one', sessionId: 'member-session', taskId: 'child', parentTaskId: 'parent', attempt: 1 },
    ])
    expect(state.view).not.toHaveProperty('workflowAssignments')
    const restored = events.slice(checkpointOffset).reduce(workspaceProjection.apply, checkpoint)
    expect(workspaceProjection.wire.view(restored)).toEqual(view)
    expect(workspaceProjection.stateSchema.parse(state).view).not.toHaveProperty('workflowAssignments')
  })

  it('keeps a prepared decision private across checkpoint recovery and consumes it at publication', () => {
    const id = brandString<TeamWorkflowInstanceId>('11111111-1111-4111-8111-111111111111')
    const graph: TeamWorkflowGraph = { nodes: [{ id: 'start', kind: 'start', name: 'Start' },
      { id: 'end', kind: 'end', name: 'End' }], edges: [{ id: 'a', from: 'start', to: 'end' }] }
    const proposal: TeamWorkflowInstance = { id, graph, status: 'proposed', attempt: 1, data: {},
      template: { id: 'report', version: 1, name: 'Report', xml: workflowXml(graph) },
      nodes: graph.nodes.map(node => ({ nodeId: node.id, status: 'waiting' })) }
    const running = { ...proposal, status: 'running' as const, reviewRevision: 1 }
    const target = { ...running, status: 'completed' as const, nodes: graph.nodes.map(node => ({ nodeId: node.id, status: 'completed' as const })) }
    const initial = workspaceProjection.init({ id: 'root' }, SessionLogOffset(0))
    const events: SessionEvent[] = [
      { type: 'workspace-team/process', seq: SessionSeq(0), time: 0, data: proposal },
      { type: 'workspace-team/process', seq: SessionSeq(1), time: 0, data: running },
      { type: 'workspace-team/process-prepared', seq: SessionSeq(2), time: 0, data: { baseRevision: 2, target, tasks: [] } },
      { type: 'workspace-team/process', seq: SessionSeq(3), time: 0, data: target },
    ]
    const old = events.slice(0, 2).reduce(workspaceProjection.apply, initial)
    const prepared = workspaceProjection.apply(workspaceProjection.stateSchema.parse(old), events[2]!)
    expect(prepared.preparedWorkflow?.target).toEqual(target)
    expect(workspaceProjection.wire.view(prepared)).toEqual(workspaceProjection.wire.view(old))
    const final = events.reduce(workspaceProjection.apply, initial)
    expect(final.view.workflow).toEqual(target)
    expect(final.preparedWorkflow).toBeUndefined()
    expect(workspaceProjection.apply(workspaceProjection.stateSchema.parse(prepared), events[3]!)).toEqual(final)
    expect(events.slice(2).reduce(workspaceProjection.apply, workspaceProjection.stateSchema.parse(old))).toEqual(final)
  })

  it('requires complete workflow and task revisions for user retirement', () => {
    const input = { expectedRevision: 3, instanceId: '11111111-1111-4111-8111-111111111111', attempt: 2, taskId: 'task-1', taskRevision: 1 }
    expect(retireWorkflowTask.safeParse(input).success).toBe(true)
    for (const patch of [{ expectedRevision: -1 }, { attempt: 0 }, { taskRevision: 0 }, { taskRevision: 1.5 },
      { instanceId: 'wrong' }, { taskId: '' }, { unexpected: true }])
      expect(retireWorkflowTask.safeParse({ ...input, ...patch }).success).toBe(false)
  })

  it('validates department identities and all member references in one configuration', () => {
    const department = { id: 'finance', name: 'Finance and accounting', responsibilities: 'Reconcile invoices' }
    const alice = { ...member, departmentId: department.id }
    const bob = { ...alice, id: 'two', enabled: false }
    const carol = { ...member, id: 'three' }
    const configuration = { expectedRevision: 0, enabled: true, members: [alice, bob, carol], departments: [department] }
    expect(configureRequest.safeParse(configuration).success).toBe(true)
    const withHead = (leaderMemberId: string) => configureRequest.safeParse({
      ...configuration, departments: [{ ...department, leaderMemberId }],
    }).success
    expect(withHead(alice.id)).toBe(true)
    expect(withHead(bob.id)).toBe(false)
    expect(withHead(carol.id)).toBe(false)
    expect(configureRequest.safeParse({ ...configuration, departments: [department, { ...department, name: 'Duplicate' }] }).success)
      .toBe(false)
    expect(configureRequest.safeParse({ ...configuration, departments: [], members: [bob, carol] }).success).toBe(false)
    expect(configureRequest.safeParse({ ...configuration, departments: [], members: [carol] }).success).toBe(true)
  })

  it('routes immutable conditions from manual and generated BPMN and rejects unsupported execution semantics', async () => {
    const nodes = ([
      ['begin', 'start'], ['choice', 'exclusive'], ['yes', 'approval'], ['no', 'agent'], ['merge', 'exclusive'], ['end', 'end'],
    ] as const).map(([id, kind]) => ({ id, name: id, kind }))
    const edges = [
      { id: 'a', from: 'begin', to: 'choice' }, { id: 'b', from: 'choice', to: 'yes', condition: { field: 'risk', equals: 'high' } },
      { id: 'c', from: 'choice', to: 'no' }, { id: 'd', from: 'yes', to: 'merge' }, { id: 'e', from: 'no', to: 'merge' }, { id: 'f', from: 'merge', to: 'end' },
    ]
    const graph: TeamWorkflowGraph = { nodes, edges }
    const xml = workflowXml(graph)
    expect(await parseWorkflow(xml)).toEqual(graph)
    await expect(parseWorkflow(xml.replaceAll('bpmn:userTask', 'bpmn:scriptTask'))).rejects.toThrow('Unsupported BPMN')
    await expect(parseWorkflow(xml.replace('<bpmn:task id="no" name="no">', '<bpmn:task id="no" name="no"><bpmn:standardLoopCharacteristics/>')))
      .rejects.toThrow('Unsupported BPMN')
    await expect(parseWorkflow(xml.replace('sourceRef="merge" targetRef="end"', 'sourceRef="merge" targetRef="begin"')))
      .rejects.toThrow()
    await expect(parseWorkflow(xml.replaceAll('bpmn:exclusiveGateway', 'bpmn:parallelGateway'))).rejects.toThrow()
    const run: TeamWorkflowInstance = {
      id: brandString<TeamWorkflowInstanceId>('instance'), template: { id: 'template', name: 'Review', version: 1, xml },
      graph, status: 'running', attempt: 1, data: {}, nodes: nodes.map(node => ({ nodeId: node.id, status: 'waiting' })),
    }
    routeWorkflow(run)
    expect(run.nodes.find(node => node.nodeId === 'choice')?.status).toBe('waiting')
    run.data.risk = 'high'
    routeWorkflow(run)
    expect(run.nodes.find(node => node.nodeId === 'no')?.status).toBe('skipped')
    expect(run.nodes.find(node => node.nodeId === 'yes')?.status).toBe('ready')
    expect(run.nodes.find(node => node.nodeId === 'merge')?.status).toBe('waiting')
  })

  it('bounds scoped deliverables and accepts unique kinds and variable evidence counts', () => {
    const scope = { label: 'Invoice reconciliation', reason: 'Reconcile this quarter’s supplier invoices' }
    const art = { kind: 'reconciliation-ledger', memberId: 'one', title: 'Ledger', html: '<html>Quarterly ledger</html>' }
    const proposal = { content: 'Review my quarter-end reconciliation', scope, artifacts: [art] }
    const parse = (input: object) => reviewRequest.safeParse({ expectedRevision: 0, ...input }).success
    expect(parse(proposal)).toBe(true)
    for (const count of [0, 4, 6, 7]) {
      const artifacts = Array.from({ length: count }, (_, kind) => ({ ...art, kind: `view-${kind}` }))
      expect(parse({ ...proposal, stage: 'architecture', artifacts })).toBe(true)
    }
    expect(parse({ ...proposal, scope: { ...scope, reason: ' ' } })).toBe(false)
    expect(parse({ ...proposal, artifacts: [art, { ...art, kind: ` ${art.kind} ` }] })).toBe(false)
    expect(parse({ ...proposal, stage: 'prototype' })).toBe(false)
    expect(parse({ ...proposal, baseRevision: 1 })).toBe(false)
    const budget = { ...proposal, content: '' }
    const exactContent = 'x'.repeat(65536 - JSON.stringify(budget).length)
    expect(parse({ ...budget, content: exactContent })).toBe(true)
    expect(parse({ ...budget, content: exactContent + 'x' })).toBe(false)
  })

  it('requires a scoped reason for an explicit workflow change and keeps the declaration out of persisted reviews', () => {
    const workflowChange = { instanceId: '11111111-1111-4111-8111-111111111111', attempt: 1 }
    const proposal = { expectedRevision: 1, content: 'Include taxes in the report', workflowChange,
      scope: { label: 'Expanded report', reason: 'The owner added taxes to the accepted report scope' } }
    expect(reviewRequest.safeParse(proposal).success).toBe(true)
    const { scope: _scope, ...unscoped } = proposal
    expect(reviewRequest.safeParse(unscoped).success).toBe(false)
    expect(reviewRequest.safeParse({ ...proposal, scope: { ...proposal.scope, reason: ' ' } }).success).toBe(false)
    for (const declaration of [{ ...workflowChange, instanceId: '' }, { ...workflowChange, attempt: 0 },
      { ...workflowChange, attempt: 1.5 }, { ...workflowChange, extra: true }]) {
      expect(reviewRequest.safeParse({ ...proposal, workflowChange: declaration }).success).toBe(false)
    }
    expect(reviewSchema.safeParse({ content: proposal.content, revision: 1, status: 'pending', workflowChange }).success).toBe(false)
  })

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
