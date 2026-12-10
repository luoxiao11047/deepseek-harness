// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { makeTranslate, SlotTestRuntime, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import * as resources from '@deepseek-ai/dsh-client-resources/client'
import { FenceCodeBlock, MarkdownDelegateProvider, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { HtmlInline } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/html/HtmlInline.tsx'
import { en as htmlEn, zh as htmlZh } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/html/locales.ts'
import type { SlotFactoryMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  DecideTeamWorkflowNode, TeamActivityEntry, TeamDepartmentId, TeamMemberConfig, TeamMemberId, TeamWorkflowInstanceId,
  TeamWorkflowNodeState, TeamProfileSettings,
} from '@deepseek-ai/dsh-team-workspace/types'
import type { MemberMcp } from '@deepseek-ai/dsh-team-workspace/capabilities'
import * as teamWorkspace from '../src/client/index.ts'
import { Activity, DeliveryReviews, TeamWorkspace, type MemberRow, type TeamWorkspaceProps } from '../src/client/TeamWorkspace.tsx'
import { TeamSettings, type TeamSettingsProps } from '../src/client/TeamSettings.tsx'
import { TeamChatContent, type TeamChatContentProps } from '../src/client/TeamChat.tsx'
import { TeamMarkdown } from '../src/client/TeamMarkdown.tsx'
import { en } from '../src/client/locales.ts'
import { buildCompanyExample, getCompanyExamples } from '../src/client/company-examples.ts'
import { parseWorkflow } from '../../../team/team-workspace/src/workflow.ts'
import { profileSettings } from '../../../team/team-workspace/src/schemas.ts'

afterEach(cleanup)

describe('company case library', () => {
  it('builds every industry and function case with independent employees and valid workflow references', async () => {
    const examples = getCompanyExamples(makeTranslate(en, commonEn))
    expect(examples).toHaveLength(11)
    const previous: TeamProfileSettings = { enabled: false, members: [member], manager: { name: 'Existing manager' } }
    const previousValue = structuredClone(previous)
    const employeeIds = new Set<string>()
    const templateIds = new Set<string>()
    for (const draft of examples) {
      for (const department of draft.departments) {
        department.selected = true
        for (const employee of department.employees) { employee.selected = true; employee.model = alternative }
      }
      for (const workflow of draft.workflows) workflow.selected = true
      const built = buildCompanyExample(draft, previous, modelGroups)
      expect(built.ok, draft.id).toBe(true)
      if (!built.ok) throw new Error('Case did not build: ' + draft.id)
      expect(built.added.templates).toHaveLength(2)
      expect(built.settings.enabled).toBe(false)
      expect(built.settings.members[0]).toEqual(member)
      expect(built.settings.manager).toEqual(previous.manager)
      expect(profileSettings.safeParse(built.settings).success).toBe(true)
      const departmentIds = new Set(built.added.departments.map(row => row.id))
      for (const employee of built.added.members) {
        expect(employeeIds.has(employee.id)).toBe(false)
        employeeIds.add(employee.id)
        expect(departmentIds.has(employee.departmentId!)).toBe(true)
        expect(employee.model).toEqual(alternative)
        expect(employee.capabilities?.skills ?? []).toEqual([])
        expect(employee.capabilities?.mcp ?? []).toEqual([])
      }
      const workCounts: number[] = []
      for (const template of built.added.templates) {
        expect(templateIds.has(template.id)).toBe(false)
        templateIds.add(template.id)
        const graph = await parseWorkflow(template.xml)
        const work = graph.nodes.filter(row => row.kind === 'agent')
        workCounts.push(work.length)
        expect(work.at(-1)?.reviewRequired).toBe(true)
        for (const node of work) {
          expect(departmentIds.has(node.departmentId!)).toBe(true)
          expect(node.responsibilities?.length).toBeGreaterThan(0)
          expect(node.deliverables?.length).toBeGreaterThan(0)
          expect(node.completionCriteria?.length).toBeGreaterThan(0)
          expect(node.writeScopes ?? []).toEqual([])
        }
      }
      expect(workCounts).toContain(1)
      expect(workCounts.some(count => count > 1)).toBe(true)
    }
    expect(templateIds.size).toBe(22)
    expect(previous).toEqual(previousValue)
  })

  it('keeps invalid choices out of the company settings', () => {
    const draft = getCompanyExamples(makeTranslate(en, commonEn)).find(row => row.id === 'support')!
    const original: TeamProfileSettings = { enabled: true, members: [member] }
    const codes = (result: ReturnType<typeof buildCompanyExample>) => result.ok ? [] : result.problems.map(problem => problem.code)
    const missing = buildCompanyExample(draft, original, modelGroups)
    expect(codes(missing)).toContain('model')
    if (!missing.ok) expect(missing.problems.some(problem => problem.code === 'model' && !!problem.name)).toBe(true)
    for (const department of draft.departments) {
      for (const employee of department.employees) employee.model = model
    }
    const department = draft.departments[0]!
    const leader = department.employees.find(employee => employee.key === department.leaderKey)!
    leader.selected = false
    expect(codes(buildCompanyExample(draft, original, modelGroups))).toContain('leader')
    leader.selected = true
    department.selected = false
    expect(codes(buildCompanyExample(draft, original, modelGroups))).toContain('reference')
    department.selected = true
    leader.name = member.name
    expect(codes(buildCompanyExample(draft, original, modelGroups))).toContain('name')
    leader.name = 'New support lead'
    leader.instructions = ' '
    expect(codes(buildCompanyExample(draft, original, modelGroups))).toContain('fields')
    leader.instructions = 'Review customer facts and draft a response.'
    expect(codes(buildCompanyExample(draft, original, []))).toContain('model')
    leader.description = ''
    expect(buildCompanyExample(draft, original, modelGroups).ok).toBe(true)
    leader.model = { ...model, contextBudget: { contextWindow: 1_000_001 } }
    expect(codes(buildCompanyExample(draft, original, contextGroups))).toContain('model')
    leader.model = { ...model, contextBudget: { contextWindow: 64_000 } }
    expect(codes(buildCompanyExample(draft, original, contextGroups))).toContain('model')
    leader.model = { ...model, contextBudget: { contextWindow: 1_000_000 } }
    const compatible = buildCompanyExample(draft, original, contextGroups)
    expect(compatible.ok).toBe(true)
    if (compatible.ok) {
      expect(compatible.added.members.find(row => row.name === leader.name)?.model.contextBudget?.contextWindow).toBe(1_000_000)
    }
    leader.model = model
    const workflow = draft.workflows[0]!
    workflow.nodes.at(-1)!.reviewRequired = false
    expect(codes(buildCompanyExample(draft, original, modelGroups))).toContain('workflow')
    workflow.nodes.at(-1)!.reviewRequired = true
    const full: TeamProfileSettings = { enabled: false, members: Array.from({ length: 128 }, (_, index) => ({
      ...member, id: `old-${index}` as TeamMemberId, name: `Old ${index}`,
    })) }
    expect(codes(buildCompanyExample(draft, full, modelGroups))).toContain('limit')
    expect(original).toEqual({ enabled: true, members: [member] })
  })

  it('browses industry and function cases without changing the company', () => {
    const { save } = setupSettings()
    fireEvent.click(screen.getByRole('tab', { name: 'Case library' }))
    expect(screen.getByRole('heading', { name: 'Customer support' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Retail and e-commerce' })).toBeTruthy()
    expect(save).not.toHaveBeenCalled()
  })

  it('previews and cancels a case without validating or saving it', () => {
    const validate = vi.fn<NonNullable<TeamSettingsProps['validateWorkflow']>>().mockResolvedValue(null)
    const { save } = setupSettings(modelGroups, { validateWorkflow: validate })
    fireEvent.click(screen.getByRole('tab', { name: 'Case library' }))
    fireEvent.click(within(screen.getByRole('article', { name: 'Customer support' })).getByRole('button', { name: 'Configure case' }))
    fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
    expect(screen.getByRole('button', { name: 'Save to company' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('heading', { name: 'Changes to your company' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('article', { name: 'Customer support' })).toBeTruthy()
    expect(validate).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('validates the selected workflows before one complete company save', async () => {
    let finishFirstValidation: (value: string | null) => void = () => { throw new Error('No pending validation') }
    const firstValidation = new Promise<string | null>((resolve) => { finishFirstValidation = resolve })
    const validate = vi.fn<NonNullable<TeamSettingsProps['validateWorkflow']>>().mockResolvedValue(null)
      .mockImplementationOnce(() => firstValidation)
    const { save, props } = setupSettings(modelGroups, { validateWorkflow: validate })
    fireEvent.click(screen.getByRole('tab', { name: 'Case library' }))
    fireEvent.click(within(screen.getByRole('article', { name: 'Customer support' })).getByRole('button', { name: 'Configure case' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Model for selected new employees' })).getByRole('button', { name: 'Model B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Apply model' }))
    fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save to company' }))
    fireEvent.click(screen.getByRole('button', { name: 'Saving…' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Workflows' }))
    expect(screen.getByRole('heading', { name: 'Changes to your company' })).toBeTruthy()
    expect(validate).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()
    finishFirstValidation(null)
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
    expect(validate).toHaveBeenCalledTimes(2)
    const [revision, next] = save.mock.calls[0]!
    expect(revision).toBe(1)
    expect(next.enabled).toBe(false)
    expect(next.members[0]).toEqual(member)
    expect(next.members.slice(1).every(employee => employee.model.provider === alternative.provider
      && employee.model.model === alternative.model)).toBe(true)
    expect(next.departments?.every(department => next.members.some(employee => employee.id === department.leaderMemberId
      && employee.departmentId === department.id))).toBe(true)
    expect(next.templates).toHaveLength(2)
    expect(props.settings.value).toEqual({ enabled: false, members: [member] })
    await waitFor(() => { expect(screen.getByText('Case saved. Changes apply to new conversations.')).toBeTruthy() })
  })

  it('retains the draft when settings change during workflow validation', async () => {
    let finishValidation: (value: string | null) => void = () => { throw new Error('No pending validation') }
    const pending = new Promise<string | null>((resolve) => { finishValidation = resolve })
    const validate = vi.fn<NonNullable<TeamSettingsProps['validateWorkflow']>>().mockImplementation(() => pending)
    const { save, props, rerender } = setupSettings(modelGroups, { validateWorkflow: validate })
    fireEvent.click(screen.getByRole('tab', { name: 'Case library' }))
    fireEvent.click(within(screen.getByRole('article', { name: 'Customer support' })).getByRole('button', { name: 'Configure case' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Model for selected new employees' })).getByRole('button', { name: 'Model B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Apply model' }))
    fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save to company' }))
    rerender(<TeamSettings {...props} settings={{ ...props.settings, revision: 2 }} />)
    finishValidation(null)
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Save to company' }).hasAttribute('disabled')).toBe(true) })
    expect(screen.getByText('Settings, models, or the draft changed. Review the changes again before saving.')).toBeTruthy()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Changes to your company' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en['examples.back'] }))
    fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
    expect(screen.getByRole('button', { name: 'Save to company' }).hasAttribute('disabled')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Save to company' }))
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
    expect(save.mock.calls[0]?.[0]).toBe(2)
  })

  it('recognizes a saved company after its save response was not confirmed', async () => {
    const validate = vi.fn<NonNullable<TeamSettingsProps['validateWorkflow']>>().mockResolvedValue(null)
    const { save, props, rerender } = setupSettings(modelGroups, { validateWorkflow: validate })
    save.mockResolvedValue('failed')
    fireEvent.click(screen.getByRole('tab', { name: 'Case library' }))
    fireEvent.click(within(screen.getByRole('article', { name: 'Customer support' })).getByRole('button', { name: 'Configure case' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Model for selected new employees' })).getByRole('button', { name: 'Model B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Apply model' }))
    fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save to company' }))
    await waitFor(() => { expect(screen.getByText(en['examples.saveFailed'])).toBeTruthy() })
    const next = save.mock.calls[0]?.[1]
    if (next === undefined) throw new Error('No company save was attempted')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText(en['examples.saveFailed'])).toBeNull()
    rerender(<TeamSettings {...props} settings={{ ...props.settings, value: next, revision: 2 }} />)
    await waitFor(() => { expect(screen.getByText(en['examples.saved'])).toBeTruthy() })
    const repeatedSave = screen.queryByRole('button', { name: 'Save to company' })
    expect(repeatedSave === null || repeatedSave.hasAttribute('disabled')).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('opens existing model settings while retaining the case draft', () => {
    const requested: string[] = []
    const { save } = setupSettings([], {
      renderFactorySlot: (key, input) => {
        if (key !== 'settings.section.view') return null
        const { id, close } = input as SlotFactoryMap['settings.section.view']['props']
        requested.push(id)
        return <button type="button" onClick={close}>Return to the company</button>
      },
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Case library' }))
    fireEvent.click(within(screen.getByRole('article', { name: 'Customer support' })).getByRole('button', { name: 'Configure case' }))
    fireEvent.click(screen.getByRole('button', { name: 'Configure models' }))
    expect(screen.getByRole('dialog', { name: 'Configure models' })).toBeTruthy()
    expect(requested).toContain('models')
    fireEvent.click(screen.getByRole('button', { name: 'Return to the company' }))
    expect(screen.getByRole('heading', { name: 'Customer support' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Preview changes' })).toBeTruthy()
    expect(save).not.toHaveBeenCalled()
  })

  it('retains a failed validation and never saves a partial company', async () => {
    const validate = vi.fn<NonNullable<TeamSettingsProps['validateWorkflow']>>().mockResolvedValue('Invalid workflow data')
    const { save } = setupSettings(modelGroups, { validateWorkflow: validate })
    fireEvent.click(screen.getByRole('tab', { name: 'Case library' }))
    fireEvent.click(within(screen.getByRole('article', { name: 'Customer support' })).getByRole('button', { name: 'Configure case' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Model for selected new employees' })).getByRole('button', { name: 'Model B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Apply model' }))
    fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save to company' }))
    await waitFor(() => { expect(screen.getByText(/The workflow could not be validated\. Invalid workflow data/u)).toBeTruthy() })
    expect(save).not.toHaveBeenCalled()
    expect(validate).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: en['examples.back'] }))
    expect(screen.getByRole('button', { name: 'Preview changes' })).toBeTruthy()
  })
})

const rootId = 'root-session' as SessionId
const childId = 'child-session' as SessionId
const model = { provider: 'provider-a', model: 'model-a' }
const alternative = { provider: 'provider-b', model: 'model-b' }
const name = 'AlexandraTheVeryLongDisplayName'.repeat(6)
const member = {
  id: 'first-member' as TeamMemberId,
  name,
  role: 'Researcher',
  instructions: 'Compare the source material',
  model,
}

const modelGroups = [
  { id: model.provider, name: 'Provider A', models: [{ id: model.model, name: 'Model A' }] },
  { id: alternative.provider, name: 'Provider B', models: [{ id: alternative.model, name: 'Model B' }] },
]

const reasoningGroups = [
  { ...modelGroups[0]!, models: [{ id: model.model, name: 'Model A', reasoning: {
    efforts: [{ id: 'low', name: 'Light' }, { id: 'high', name: 'Thorough' }], defaultEffort: 'low',
  } }] },
  { ...modelGroups[1]!, models: [{ id: alternative.model, name: 'Model B', reasoning: {
    efforts: [{ id: 'max', name: 'Maximum' }],
  } }] },
]

const contextGroups = [
  { ...reasoningGroups[0]!, models: [{ ...reasoningGroups[0]!.models[0]!, context: {
    contextWindow: 1_000_000, defaultMaxTokens: 64_000,
  } }] },
  { ...reasoningGroups[1]!, models: [{ ...reasoningGroups[1]!.models[0]!, context: {
    contextWindow: 64_000, defaultMaxTokens: 16_000,
  } }] },
]

const setupSettings = (groups = modelGroups, overrides: Partial<TeamSettingsProps> = {}) => {
  const save = vi.fn<TeamSettingsProps['save']>().mockResolvedValue('saved')
  const props: TeamSettingsProps = {
    settings: { status: 'ready', value: { enabled: false, members: [member] }, revision: 1, writable: true, base: null, user: null },
    catalog: { status: 'ready', error: null, value: { default: model, groups, failures: [], routableProviders: ['provider-a', 'provider-b'] } },
    save,
    renderFactorySlot: (key, input) => {
      if (key !== 'model.selection.catalog-picker') return null
      const { onSelect } = input as SlotFactoryMap['model.selection.catalog-picker']['props']
      return <button type="button" onClick={() => { onSelect(alternative) }}>Model B</button>
    },
    t: makeTranslate(en, commonEn),
    ...overrides,
  }
  return { ...render(<TeamSettings {...props} />), save, props }
}

const setupDepartmentSettings = (...args: Parameters<typeof setupSettings>) => {
  const result = setupSettings(...args)
  fireEvent.click(screen.getByRole('tab', { name: 'Departments' }))
  return result
}

const setup = (overrides: Partial<TeamWorkspaceProps> = {}) => {
  const decide = vi.fn<TeamWorkspaceProps['decide']>().mockResolvedValue(null)
  const openSession = vi.fn<TeamWorkspaceProps['openSession']>()
  const retry = vi.fn()
  const props: TeamWorkspaceProps = {
    rootId,
    team: { enabled: true, revision: 1, members: [member] },
    members: [{ config: member, modelLabel: 'Model A', state: 'waiting', unavailable: false }],
    activity: { phase: 'ready', entries: [], hasMore: false, loadingOlder: false },
    decide,
    openSession,
    retry,
    loadOlder: vi.fn(),
    renderFactorySlot: () => null,
    t: makeTranslate(en, commonEn),
    ...overrides,
  }
  return { ...render(<TeamWorkspace {...props} />), props, decide, openSession, retry }
}

const activityScrollGeometry = (height: number, viewport: number) => {
  const geometry = { height, viewport }
  const contentHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-team-activity-scroll') ? geometry.height : 0
  })
  onTestFinished(() => { contentHeight.mockRestore() })
  const visibleHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-team-activity-scroll') ? geometry.viewport : 0
  })
  onTestFinished(() => { visibleHeight.mockRestore() })
  return geometry
}

describe('Team activity rendering', () => {
  it('keeps returned workflow resumption blocked by its unfinished assignments in the Team view', () => {
    const taskId = '20' as NonNullable<NonNullable<TeamWorkspaceProps['recovery']>['board']>['tasks'][number]['id']
    const start = vi.fn().mockResolvedValue(null)
    const { props, rerender } = setup({ workflowCommands: { start }, team: { enabled: true, revision: 8, members: [member],
      workflow: { id: 'returned' as TeamWorkflowInstanceId, status: 'returned', attempt: 2, data: {},
        template: { id: 'delivery', version: 1, name: 'Delivery', xml: '<definitions />' }, graph: { nodes: [], edges: [] }, nodes: [] },
      workflowAssignments: [{ memberId: member.id, sessionId: childId, taskId, attempt: 1 }] },
    recovery: { board: { enabled: true, tasks: [{ id: taskId, revision: 4, subject: 'Implement report', description: 'Keep evidence',
      status: 'in_progress', ownerId: childId, blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] }] },
    members: [], managerModel: model, catalog: { status: 'idle', value: null, error: null } } })
    expect(screen.getByText('Task 20 · Implement report')).toBeTruthy()
    const resume = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm and resume' })
    expect(resume.disabled).toBe(true)
    fireEvent.click(resume)
    expect(start).not.toHaveBeenCalled()
    rerender(<TeamWorkspace {...props} recovery={{ ...props.recovery!, board: { enabled: true, tasks: [] } }} />)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm and resume' }).disabled).toBe(false)
    expect(start).not.toHaveBeenCalled()
  })

  it('groups employees by their saved departments and shows only the manager on the Agents tab', () => {
    const finance = 'finance' as TeamDepartmentId
    const operations = 'operations' as TeamDepartmentId
    setupSettings(modelGroups, { settings: {
      status: 'ready', revision: 1, writable: true, base: null, user: null,
      value: { enabled: true, manager: { name: 'Morgan' }, members: [
        { ...member, departmentId: finance },
        { ...member, id: 'other' as TeamMemberId, name: 'Disabled employee', departmentId: operations, enabled: false },
        { ...member, id: 'legacy' as TeamMemberId, name: 'Unassigned employee' },
      ], departments: [
        { id: finance, name: 'Finance', responsibilities: 'Reconcile invoices.', leaderMemberId: member.id },
        { id: operations, name: 'Operations', responsibilities: 'Receive deliveries.' },
      ] },
    } })
    const agents = within(screen.getByRole('tabpanel', { name: 'Agents' }))
    expect(agents.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Morgan')
    expect(agents.queryByText(name)).toBeNull()
    expect(agents.queryByRole('button', { name: 'Add member' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Departments' }))
    const financeGroup = within(screen.getByRole('region', { name: 'Finance' }))
    expect(financeGroup.getByRole('heading', { name })).toBeTruthy()
    expect(financeGroup.getByText('Department lead', { exact: true })).toBeTruthy()
    const operationsGroup = within(screen.getByRole('region', { name: 'Operations' }))
    expect(operationsGroup.getByText('Disabled employee')).toBeTruthy()
    expect(operationsGroup.getByText('Disabled', { exact: true })).toBeTruthy()
    const unassigned = within(screen.getByRole('region', { name: 'Unassigned' }))
    expect(unassigned.getByRole('button', { name: 'Edit Unassigned employee' })).toBeTruthy()
    fireEvent.click(financeGroup.getByRole('button', { name: 'Add member' }))
    const editor = within(screen.getByRole('dialog', { name: 'Add agent' }))
    expect(editor.getByRole<HTMLSelectElement>('combobox', { name: 'Department' }).value).toBe(finance)
  })

  it('saves the general manager identity and instructions together', async () => {
    const { save } = setupSettings()
    const editor = within(screen.getByRole('form', { name: 'Edit general manager' }))
    expect(screen.queryByRole('button', { name: 'Edit general manager' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(editor.queryByRole('button', { name: 'Model B' })).toBeNull()
    expect(editor.getByRole<HTMLTextAreaElement>('textbox', { name: 'Management instructions' }).maxLength).toBe(16384)
    fireEvent.change(editor.getByLabelText('Name'), { target: { value: '  Morgan  ' } })
    fireEvent.change(editor.getByLabelText('Management instructions'), { target: { value: 'Coordinate the budget review.' } })
    fireEvent.click(editor.getByRole('button', { name: 'Save general manager' }))
    await waitFor(() =>{  expect(save).toHaveBeenCalledWith(1, {
      enabled: false, members: [member], manager: { name: 'Morgan', instructions: 'Coordinate the budget review.' },
    }) })
  })

  it('retains failed inline manager edits for retry', async () => {
    const save = vi.fn<TeamSettingsProps['save']>().mockResolvedValueOnce('failed').mockResolvedValue('saved')
    setupSettings(modelGroups, { save })
    const editor = within(screen.getByRole('form', { name: 'Edit general manager' }))
    fireEvent.change(editor.getByLabelText('Name'), { target: { value: 'Morgan' } })
    fireEvent.click(editor.getByRole('button', { name: 'Save general manager' }))
    await waitFor(() => { expect(editor.getByRole('alert').textContent).toContain('Could not save') })
    expect(editor.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Morgan')
    fireEvent.click(editor.getByRole('button', { name: 'Save general manager' }))
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(2) })
    expect(save.mock.calls[1]?.[0]).toBe(1)
  })

  it('keeps dirty manager edits on revision changes until they are cancelled', () => {
    const { props, rerender, save } = setupSettings()
    const editor = within(screen.getByRole('form', { name: 'Edit general manager' }))
    fireEvent.change(editor.getByLabelText('Name'), { target: { value: 'Unsaved manager' } })
    const settings = { ...props.settings, revision: 2, value: { ...props.settings.value!, manager: { name: 'Latest manager' } } }
    rerender(<TeamSettings {...props} settings={settings} />)
    expect(editor.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Unsaved manager')
    expect(editor.getByRole('alert')).toBeTruthy()
    expect(editor.getByRole<HTMLButtonElement>('button', { name: 'Save general manager' }).disabled).toBe(true)
    fireEvent.click(editor.getByRole('button', { name: 'Save general manager' }))
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(editor.getByRole('button', { name: 'Cancel' }))
    expect(editor.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Latest manager')
    expect(editor.queryByRole('alert')).toBeNull()
  })

  it('uses current manager defaults for clean forms and keeps read-only settings unsavable', () => {
    const { props, rerender } = setupSettings()
    const settings = { ...props.settings, revision: 2, writable: false,
      value: { ...props.settings.value!, manager: { name: 'Latest manager', instructions: 'Read only.' } } }
    rerender(<TeamSettings {...props} settings={settings} />)
    const editor = within(screen.getByRole('form', { name: 'Edit general manager' }))
    expect(editor.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Latest manager')
    expect(editor.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).readOnly).toBe(true)
    expect(editor.getByRole<HTMLButtonElement>('button', { name: 'Save general manager' }).disabled).toBe(true)
  })

  it('requires reassignment before disabling, moving, or deleting a department lead', () => {
    const id = 'finance' as TeamDepartmentId
    setupDepartmentSettings(modelGroups, {
      settings: {
        status: 'ready', revision: 1, writable: true, base: null, user: null,
        value: { enabled: true, members: [{ ...member, departmentId: id }],
          departments: [{ id, name: 'Finance', responsibilities: 'Reconcile accounts.', leaderMemberId: member.id }] },
      },
    })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: `Delete ${name}` }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const editor = within(screen.getByRole('dialog'))
    expect(editor.getByRole<HTMLSelectElement>('combobox', { name: 'Department' }).disabled).toBe(true)
    expect(editor.getByRole<HTMLButtonElement>('switch', { name: 'Agent enabled' }).disabled).toBe(true)
  })

  it('shows recorded evidence and returns an approval against its displayed workflow attempt', async () => {
    const instanceId = 'work-instance' as TeamWorkflowInstanceId
    const decide = vi.fn<(request: DecideTeamWorkflowNode) => Promise<null>>().mockResolvedValue(null)
    setup({
      team: { enabled: true, revision: 15, members: [member], workflow: {
        id: instanceId, template: { id: 'finance', name: 'Month-end review', version: 4, xml: '<bpmn:definitions />' },
        status: 'running', attempt: 2, data: {},
        graph: {
          nodes: [{ id: 'Prepare', name: 'Prepare report', kind: 'agent', deliverables: ['Closing report'] },
            { id: 'Approve', name: 'Confirm report', kind: 'approval' }],
          edges: [{ id: 'Next', from: 'Prepare', to: 'Approve' }],
        },
        nodes: [{ nodeId: 'Prepare', status: 'completed', evidence: '**Balance** verified against 34 invoices.' },
          { nodeId: 'Approve', status: 'ready' }],
      } },
      workflowCommands: { decide },
    })
    expect(screen.getByText('Closing report')).toBeTruthy()
    const review = screen.getByText('Confirm report').closest('li')!
    fireEvent.click(within(review).getByText('Prepare report evidence'))
    expect(within(review).getByText('Balance')).toBeTruthy()
    fireEvent.click(within(review).getByRole('button', { name: 'Request rework' }))
    fireEvent.change(within(review).getByLabelText('Activity to redo'), { target: { value: 'Prepare' } })
    fireEvent.change(within(review).getByLabelText('Requested changes'), { target: { value: 'Include reconciliation.' } })
    fireEvent.click(within(review).getByRole('button', { name: 'Send for rework' }))
    await waitFor(() =>{  expect(decide).toHaveBeenCalledWith({
      expectedRevision: 15, instanceId, attempt: 2, nodeId: 'Approve',
      decision: 'return', reworkNodeId: 'Prepare', feedback: 'Include reconciliation.',
    }) })
  })

  it('allows returning the first approval to a completed start event', async () => {
    const instanceId = 'initial-approval-instance' as TeamWorkflowInstanceId
    const decide = vi.fn<(request: DecideTeamWorkflowNode) => Promise<null>>().mockResolvedValue(null)
    setup({
      team: { enabled: true, revision: 9, members: [member], workflow: {
        id: instanceId, template: { id: 'initial-approval', name: 'Review scope', version: 1, xml: '<bpmn:definitions />' },
        status: 'running', attempt: 1, data: {},
        graph: {
          nodes: [{ id: 'Begin', name: 'Start', kind: 'start' }, { id: 'Approve', name: 'Confirm scope', kind: 'approval' }],
          edges: [{ id: 'Next', from: 'Begin', to: 'Approve' }],
        },
        nodes: [{ nodeId: 'Begin', status: 'completed' }, { nodeId: 'Approve', status: 'ready' }],
      } },
      workflowCommands: { decide },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Request rework' }))
    fireEvent.change(screen.getByLabelText('Activity to redo'), { target: { value: 'Begin' } })
    fireEvent.change(screen.getByLabelText('Requested changes'), { target: { value: 'Revise the scope.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send for rework' }))
    await waitFor(() => {
      expect(decide).toHaveBeenCalledWith({
        expectedRevision: 9, instanceId, nodeId: 'Approve', attempt: 1,
        decision: 'return', feedback: 'Revise the scope.', reworkNodeId: 'Begin',
      })
    })
  })

  it('shows the proposed workflow in Chat and removes the full plan once it starts', async () => {
    const start = vi.fn<NonNullable<NonNullable<TeamWorkspaceProps['workflowCommands']>['start']>>().mockResolvedValue(null)
    const workflow: NonNullable<TeamWorkspaceProps['team']['workflow']> = {
      id: 'proposed-instance' as TeamWorkflowInstanceId, status: 'proposed', attempt: 0, data: {},
      template: { id: 'closing', name: 'Close the books', version: 2, xml: '<bpmn:definitions />' },
      graph: { nodes: [{ id: 'Work', name: 'Prepare closing report', kind: 'agent' }], edges: [] },
      nodes: [{ nodeId: 'Work', status: 'waiting' }],
    }
    const props: TeamChatContentProps = {
      rootId, team: { enabled: true, revision: 8, members: [member], workflow }, workflowCommands: { start },
      activity: { phase: 'ready', entries: [], hasMore: false, loadingOlder: false },
      decide: vi.fn().mockResolvedValue(null), openSession: () => {}, retry: () => {}, loadOlder: () => {},
      dialogue: false, t: makeTranslate(en, commonEn),
    }
    const { rerender } = render(<TeamChatContent {...props} />)
    expect(screen.getByText('Prepare closing report')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Start workflow' }))
    await waitFor(() => { expect(start).toHaveBeenCalledExactlyOnceWith({ expectedRevision: 8, instanceId: workflow.id }) })
    for (const status of ['running', 'returned', 'completed'] as const) {
      rerender(<TeamChatContent {...props} team={{ ...props.team, workflow: { ...workflow, status } }} />)
      expect(screen.queryByText('Prepare closing report')).toBeNull()
      expect(screen.queryByText('Close the books')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Workflow diagram' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Confirm and resume' })).toBeNull()
    }
  })

  it('offers the existing template picker before a workflow is proposed', async () => {
    const propose = vi.fn<NonNullable<NonNullable<TeamWorkspaceProps['workflowCommands']>['propose']>>().mockResolvedValue(null)
    const template = { id: 'closing', name: 'Close the books', version: 2, xml: '<bpmn:definitions />' }
    const props: TeamChatContentProps = {
      rootId, team: { enabled: true, revision: 8, members: [member], templates: [template] }, workflowCommands: { propose },
      activity: { phase: 'ready', entries: [], hasMore: false, loadingOlder: false },
      decide: vi.fn().mockResolvedValue(null), openSession: () => {}, retry: () => {}, loadOlder: () => {},
      dialogue: false, t: makeTranslate(en, commonEn),
    }
    const { rerender } = render(<TeamChatContent {...props} />)
    fireEvent.change(screen.getByLabelText('Workflow template'), { target: { value: template.id } })
    fireEvent.click(screen.getByRole('button', { name: 'Propose template' }))
    await waitFor(() => { expect(propose).toHaveBeenCalledExactlyOnceWith({ expectedRevision: 8, template }) })
    rerender(<TeamChatContent {...props} workflowCommands={{}} />)
    expect(screen.queryByLabelText('Workflow template')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Propose template' })).toBeNull()
  })

  it('keeps only ready human confirmation nodes in Chat with their recorded evidence', async () => {
    const decide = vi.fn<(request: DecideTeamWorkflowNode) => Promise<null>>().mockResolvedValue(null)
    const instanceId = 'approval-instance' as TeamWorkflowInstanceId
    const props: TeamChatContentProps = {
      rootId, team: { enabled: true, revision: 11, members: [member], workflow: {
        id: instanceId, status: 'running', attempt: 3, data: {},
        template: { id: 'closing', name: 'Close the books', version: 2, xml: '<bpmn:definitions />' },
        graph: { nodes: [{ id: 'Work', name: 'Prepare closing report', kind: 'agent' },
          { id: 'Approve', name: 'Confirm closing report', kind: 'approval' },
          { id: 'Later', name: 'Publish accounts', kind: 'agent' }],
        edges: [{ id: 'Next', from: 'Work', to: 'Approve' }, { id: 'Publish', from: 'Approve', to: 'Later' }] },
        nodes: [{ nodeId: 'Work', status: 'completed', evidence: '**Balanced** against 22 invoices.' },
          { nodeId: 'Approve', status: 'ready' }, { nodeId: 'Later', status: 'waiting' }],
      } }, workflowCommands: { decide }, activity: { phase: 'ready', entries: [], hasMore: false, loadingOlder: false },
      decide: vi.fn().mockResolvedValue(null), openSession: () => {}, retry: () => {}, loadOlder: () => {},
      dialogue: false, t: makeTranslate(en, commonEn),
    }
    const { rerender } = render(<TeamChatContent {...props} />)
    expect(screen.queryByText('Prepare closing report')).toBeNull()
    expect(screen.queryByText('Publish accounts')).toBeNull()
    fireEvent.click(screen.getByText('Prepare closing report evidence'))
    expect(screen.getByText('Balanced')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Approve activity' }))
    await waitFor(() => {
      expect(decide).toHaveBeenCalledExactlyOnceWith({ expectedRevision: 11, instanceId, attempt: 3, nodeId: 'Approve', decision: 'approve' })
    })
    rerender(<TeamChatContent {...props} workflowCommands={{}} />)
    expect(screen.getByText('Confirm closing report')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Approve activity' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Request rework' })).toBeNull()
  })

  it.each([
    { reviewRequired: false, evidence: 'Task output', reviewTasks: [{ taskId: 'proof' as NonNullable<TeamWorkflowNodeState['reviewTasks']>[number]['taskId'], revision: 1 }] },
    { reviewRequired: true, evidence: 'Task output' },
    { reviewRequired: true, reviewTasks: [{ taskId: 'proof' as NonNullable<TeamWorkflowNodeState['reviewTasks']>[number]['taskId'], revision: 1 }] },
  ])('does not offer a task confirmation without its required review evidence: %j', ({ reviewRequired, ...state }) => {
    render(<TeamChatContent rootId={rootId} team={{ enabled: true, revision: 12, members: [member], workflow: {
      id: 'working-instance' as TeamWorkflowInstanceId, status: 'running', attempt: 2, data: {},
      template: { id: 'work', name: 'Reconcile accounts', version: 1, xml: '<bpmn:definitions />' },
      graph: { nodes: [{ id: 'Work', name: 'Prepare closing report', kind: 'agent', reviewRequired }], edges: [] },
      nodes: [{ nodeId: 'Work', status: 'ready', ...state }],
    } }} workflowCommands={{ decide: vi.fn().mockResolvedValue(null) }}
    activity={{ phase: 'ready', entries: [], hasMore: false, loadingOlder: false }}
    decide={vi.fn().mockResolvedValue(null)} openSession={() => {}} retry={() => {}} loadOlder={() => {}}
    dialogue={false} t={makeTranslate(en, commonEn)} />)
    expect(screen.queryByRole('button', { name: 'Confirm completion' })).toBeNull()
    expect(screen.queryByText('Prepare closing report')).toBeNull()
  })

  it('lets the user confirm a completed task from the main chat', async () => {
    const instanceId = 'proof-instance' as TeamWorkflowInstanceId
    const decide = vi.fn<(request: DecideTeamWorkflowNode) => Promise<null>>().mockResolvedValue(null)
    render(<TeamChatContent rootId={rootId} team={{ enabled: true, revision: 12, members: [member], workflow: {
      id: instanceId, status: 'running', attempt: 2, data: {},
      template: { id: 'review-work', name: 'Review invoices', version: 1, xml: '<bpmn:definitions />' },
      graph: { nodes: [{ id: 'Work', name: 'Reconcile invoices', kind: 'agent', reviewRequired: true }], edges: [] },
      nodes: [{ nodeId: 'Work', status: 'ready', evidence: '**Verified 22 invoices.**',
        reviewTasks: [{ taskId: 'reconcile-invoices' as NonNullable<TeamWorkflowNodeState['reviewTasks']>[number]['taskId'], revision: 3 }] }],
    } }} workflowCommands={{ decide }} activity={{ phase: 'ready', entries: [], hasMore: false, loadingOlder: false }}
    decide={vi.fn().mockResolvedValue(null)} openSession={() => {}} retry={() => {}} loadOlder={() => {}}
    t={makeTranslate(en, commonEn)} />)
    expect(screen.getByText('Verified 22 invoices.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm completion' }))
    await waitFor(() => {
      expect(decide).toHaveBeenCalledWith({ expectedRevision: 12, instanceId, attempt: 2, nodeId: 'Work', decision: 'approve' })
    })
  })

  it.each(['finance-reconciliation', 'prototype'])('previews and approves a scoped %s delivery in Chat', async (kind) => {
    const decide = vi.fn<TeamWorkspaceProps['decide']>().mockResolvedValue(null)
    const title = 'Invoice-to-payment reconciliation'
    const html = `<svg viewBox="0 0 180 28" role="img" aria-label="Invoice payment relationship">
      <defs><marker id="many" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto">
        <path d="M0 4L8 0M0 4L8 8" /></marker></defs>
      <text x="0" y="16">Invoice PK</text><text x="110" y="16">Payment FK</text>
      <path d="M58 16H102" marker-end="url(#many)" />
    </svg><script>window.previewLoaded = true</script>`
    const runtime = await SlotTestRuntime.create()
    onTestFinished(() => runtime.dispose())
    const locale = new LocaleRuntime(runtime.ctx)
    runtime.ctx.provide('locale', locale)
    locale.register('common', { en: commonEn, zh: commonZh })
    locale.register('documentHtml', { en: htmlEn, zh: htmlZh })
    locale.setLocale('en')
    runtime.slots.installLocale(locale)
    runtime.slots.registerFactory({
      name: 'document.html.inline', scope: 'root', locale: 'documentHtml',
      inject: () => ({ hooks: { interactivePreview: { getSnapshot: () => true, subscribe: () => () => {} } } }),
    }, HtmlInline)
    await runtime.root.declare({}, ({ renderFactorySlot }) => (
      <TeamChatContent rootId={rootId} team={{ enabled: true, revision: 6, members: [member], review: {
        revision: 4, status: 'pending', content: 'Check this month’s invoices',
        scope: { label: 'Finance review', reason: 'The report covers unpaid invoices.' },
        artifacts: [{ kind, memberId: member.id, title, html }],
      } }} activity={{ phase: 'ready', entries: [], hasMore: false, loadingOlder: false }} decide={decide} canDecide
      openSession={() => {}} retry={() => {}} loadOlder={() => {}} t={makeTranslate(en, commonEn)} renderFactorySlot={renderFactorySlot} />
    ))
    runtime.renderRoot()

    expect(screen.getByText('Finance review')).toBeTruthy()
    expect(screen.getByText('The report covers unpaid invoices.')).toBeTruthy()
    const figure = screen.getByRole('figure')
    expect(within(figure).getByRole('heading', { name: title })).toBeTruthy()
    expect(within(figure).getByText(name)).toBeTruthy()
    expect(within(figure).queryByText('HTML prototype')).toBeNull()
    fireEvent.click(within(figure).getByRole('button', { name: 'Expand preview' }))
    const dialog = screen.getByRole('dialog', { name: title })
    for (const frame of [within(figure).getByTitle(title), within(dialog).getByTitle(title)]) {
      expect(frame.getAttribute('sandbox')).toBe('')
      const document = new DOMParser().parseFromString(frame.getAttribute('srcdoc') ?? '', 'text/html')
      expect([...document.querySelectorAll('svg text')].map(node => node.textContent)).toEqual(['Invoice PK', 'Payment FK'])
      expect(document.querySelector('path[marker-end="url(#many)"]')).not.toBeNull()
      expect(document.querySelector('marker#many path')).not.toBeNull()
      expect(document.querySelector('script')).toBeNull()
    }
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delivery' }))
    await waitFor(() => { expect(decide).toHaveBeenCalledExactlyOnceWith(6, 4, 'approve') })
  })

  it.each(['review', 'activity', 'conversation'] as const)('renders a complete HTML fence as a static page in %s', async (region) => {
    const html = '<!doctype html><html><head><style>h1 { color: blue; }</style></head><body><h1>Inventory prototype</h1><script>window.previewLoaded = true</script><img src="https://example.com/track.png"></body></html>'
    const text = `Before preview\n\n\`\`\`html\n${html}\n\`\`\`\n\nAfter preview`
    const activity: TeamActivityEntry = { kind: 'message', sourceSessionId: childId, seq: 1, time: 1000, text }
    const runtime = await SlotTestRuntime.create()
    onTestFinished(() => runtime.dispose())
    const locale = new LocaleRuntime(runtime.ctx)
    runtime.ctx.provide('locale', locale)
    locale.register('common', { en: commonEn, zh: commonZh })
    locale.register('documentHtml', { en: htmlEn, zh: htmlZh })
    locale.setLocale('en')
    runtime.slots.installLocale(locale)
    runtime.slots.registerFactory({
      name: 'document.html.inline', scope: 'root', locale: 'documentHtml',
      inject: () => ({ hooks: { interactivePreview: { getSnapshot: () => false, subscribe: () => () => {} } } }),
    }, HtmlInline)
    await runtime.root.declare({}, ({ renderFactorySlot }) => {
      const props: TeamWorkspaceProps = {
        rootId, team: { enabled: true, revision: 3, members: [member], ...region === 'review' ? {
          review: { revision: 2, stage: 'prototype', status: 'pending', content: text },
        } : {} },
        members: [{ config: { ...member, sessionId: childId, started: true }, modelLabel: 'Model A', state: 'idle', unavailable: false }],
        activity: { phase: 'ready', entries: region === 'review' ? [] : [activity], hasMore: false, loadingOlder: false },
        decide: async () => null, openSession: () => {}, retry: () => {}, loadOlder: () => {},
        renderFactorySlot, t: makeTranslate(en, commonEn),
      }
      return region === 'conversation'
        ? <Activity {...props} conversation />
        : <TeamWorkspace {...props} />
    })
    runtime.renderRoot()

    expect(screen.getByText('Before preview')).toBeTruthy()
    expect(screen.getByText('After preview')).toBeTruthy()
    const frame = screen.getByTitle('HTML prototype')
    expect(frame.getAttribute('sandbox')).toBe('')
    const document = new DOMParser().parseFromString(frame.getAttribute('srcdoc') ?? '', 'text/html')
    expect(document.querySelector('h1')?.textContent).toBe('Inventory prototype')
    expect(document.querySelector('script')).toBeNull()
    expect(document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')).toContain('img-src data:')
    const source = screen.getByText('View source').closest('details')!
    expect(source.open).toBe(false)
    expect(source.textContent).toContain(html)
    fireEvent.click(screen.getByRole('button', { name: 'Expand preview' }))
    const dialog = screen.getByRole('dialog', { name: 'HTML prototype' })
    expect(within(dialog).getByTitle('HTML prototype').getAttribute('sandbox')).toBe('')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    ['html', '<html><body>Still being written'],
    ['html', '<div>HTML example fragment</div>'],
    ['typescript', '<html><body>String literal example</body></html>'],
  ])('keeps a %s example without a complete HTML document as code', (language, code) => {
    const preview = vi.fn<TeamWorkspaceProps['renderFactorySlot']>().mockReturnValue(null)
    const { container } = setup({ renderFactorySlot: preview, team: { enabled: true, revision: 3, members: [member],
      review: { revision: 2, status: 'pending', content: `\`\`\`${language}\n${code}\n\`\`\`` } } })
    expect(container.querySelector('pre')?.textContent).toContain(code)
    expect(preview.mock.calls.some(([key]) => key === 'document.html.inline')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Expand preview' })).toBeNull()
  })

  it.each([
    ['company root', true], ['company member', true], ['other child', false], ['unrelated root', false],
    ['streaming member', false], ['team Markdown', true],
  ] as const)('limits registered Chat HTML previews to recognized company conversations: %s', async (scene, previewed) => {
    const html = '<!doctype html><html><body><h1>Member prototype</h1><script>window.previewLoaded = true</script></body></html>'
    const text = `\`\`\`html\n${html}\n\`\`\``
    const runtime = await SlotTestRuntime.create()
    onTestFinished(() => runtime.dispose())
    const locale = new LocaleRuntime(runtime.ctx)
    runtime.ctx.provide('locale', locale)
    locale.register('common', { en: commonEn, zh: commonZh })
    locale.register('documentHtml', { en: htmlEn, zh: htmlZh })
    locale.setLocale('en')
    runtime.slots.installLocale(locale)
    const settings = stubConfigForm<TeamProfileSettings>()
    runtime.ctx.reflect.provide('configForms', { get: () => settings.scope, whileServed: () => () => {} })
    runtime.ctx.reflect.provide('modelDirectories', { catalogSource: createSnapshotStore({ status: 'loading' }) })
    runtime.ctx.reflect.provide('uiSubagent', { openConversationAside: vi.fn() })
    runtime.ctx.reflect.provide('sidebarRight', { mounted: createSnapshotStore<SessionId | undefined>(rootId), openResource: vi.fn() })
    runtime.ctx.reflect.provide('sidebarRightTabs', { register: () => () => {} })
    runtime.remote.provideNamespaces({ teamWorkspace: {}, session: {}, subagents: {} })
    const child = !scene.endsWith('root')
    const sessionId = child ? childId : rootId
    await runtime.sessions.add({ id: rootId })
    await runtime.sessions.add({ id: childId, summary: { parentId: rootId }, snapshot: {
      subagent: { address: { parentSessionId: rootId, childSessionId: childId, mode: 'continuable' } },
    } })
    if (scene !== 'unrelated root') {
      const team = { enabled: true, revision: 3, members: [{ ...member, role: 'Accountant',
        sessionId: scene === 'other child' ? 'different-child' as SessionId : childId }] }
      await runtime.sessions.setProjection(rootId, 'teamWorkspace', team)
      runtime.sessions.list.update((draft) => {
        draft.projectionsBySession = { ...draft.projectionsBySession,
          [rootId]: { state: 'ready', error: null, values: { teamWorkspace: team } } }
      })
    }
    const reference = runtime.sessions.retain(sessionId, { source: 'mainView' })
    onTestFinished(() => { reference.release() })
    await runtime.mount(resources)
    runtime.slots.registerFactory({
      name: 'document.html.inline', scope: 'root', locale: 'documentHtml',
      inject: () => ({ hooks: { interactivePreview: { getSnapshot: () => false, subscribe: () => () => {} } } }),
    }, HtmlInline)
    await runtime.root.declare({ 'conversation.chat.markdown.fence': { kind: 'hoc', scope: 'session' } },
      ({ renderSlot, renderFactorySlot, SessionProvider }) => {
        const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
        return <SessionProvider session={reference}><MarkdownDelegateProvider renderCode={fence => (
          renderSlot('conversation.chat.markdown.fence', fence, { entryKey: fence.lang,
            children: <FenceCodeBlock lang={fence.lang} code={fence.code} streaming={fence.streaming} labels={labels.code} /> })
        )}>
          {scene === 'team Markdown'
            ? <TeamMarkdown text={text} t={makeTranslate(en, commonEn)} renderFactorySlot={renderFactorySlot} />
            : <MarkdownText text={text} labels={labels} streaming={scene === 'streaming member'} />}
        </MarkdownDelegateProvider></SessionProvider>
      })
    runtime.slots.register({ name: 'conversation.chat.markdown.fence', id: 'source', key: 'html' }, ({ children }) => children)
    await runtime.mount(teamWorkspace)
    const { container } = runtime.renderRoot()

    expect(container.querySelectorAll('iframe[data-html-preview]')).toHaveLength(previewed ? 1 : 0)
    if (!previewed) {
      expect(container.querySelector('pre')?.textContent).toContain(html)
      return
    }
    const frame = screen.getByTitle('HTML prototype')
    expect(frame.getAttribute('sandbox')).toBe('')
    const document = new DOMParser().parseFromString(frame.getAttribute('srcdoc') ?? '', 'text/html')
    expect(document.querySelector('h1')?.textContent).toBe('Member prototype')
    expect(document.querySelector('script')).toBeNull()
    const source = screen.getByText('View source').closest('details')!
    fireEvent.click(screen.getByText('View source'))
    expect(source.open).toBe(true)
    expect(source.querySelector('pre')?.textContent).toContain(html)
    expect(source.querySelector('iframe')).toBeNull()
    expect(container.querySelectorAll('iframe[data-html-preview]')).toHaveLength(1)
  })

  it('preserves an inherited HTML fragment renderer when the company document preview does not apply', () => {
    const fragment = '<div>HTML fragment</div>'
    const { container } = render(<MarkdownDelegateProvider renderCode={() => <p>Inherited HTML fragment presentation</p>}>
      <TeamMarkdown text={`\`\`\`html\n${fragment}\n\`\`\``} t={makeTranslate(en, commonEn)} renderFactorySlot={() => null} />
    </MarkdownDelegateProvider>)
    expect(screen.getByText('Inherited HTML fragment presentation')).toBeTruthy()
    expect(container.querySelector('pre')).toBeNull()
    expect(container.querySelector('iframe')).toBeNull()
  })

  it.each([false, true])('honors the accepted interactive-preview preference (%s) for script-built pages', async (accepted) => {
    const html = '<!doctype html><html><body><div id="root"></div><script>document.querySelector("#root").textContent="Script-built prototype"</script></body></html>'
    const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    const create = vi.fn<(blob: Blob) => string>().mockReturnValue('blob:https://preview.invalid/team-prototype')
    const revoke = vi.fn<(url: string) => void>()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
    onTestFinished(() => {
      if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
      else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
      if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
      else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
    })
    const runtime = await SlotTestRuntime.create()
    onTestFinished(() => runtime.dispose())
    const locale = new LocaleRuntime(runtime.ctx)
    runtime.ctx.provide('locale', locale)
    locale.register('common', { en: commonEn, zh: commonZh })
    locale.register('documentHtml', { en: htmlEn, zh: htmlZh })
    locale.setLocale('en')
    runtime.slots.installLocale(locale)
    runtime.slots.registerFactory({
      name: 'document.html.inline', scope: 'root', locale: 'documentHtml',
      inject: () => ({ hooks: { interactivePreview: { getSnapshot: () => accepted, subscribe: () => () => {} } } }),
    }, HtmlInline)
    await runtime.root.declare({}, ({ renderFactorySlot }) => (
      <TeamMarkdown text={`\`\`\`html\n${html}\n\`\`\``} t={makeTranslate(en, commonEn)} renderFactorySlot={renderFactorySlot} />
    ))
    runtime.renderRoot()

    const frame = await screen.findByTitle('HTML prototype')
    expect(frame.getAttribute('sandbox')).toBe(accepted ? 'allow-scripts' : '')
    expect(screen.getByText('Interactive pages follow Settings → General → Chat experience → Show coding view.')).toBeTruthy()
    if (!accepted) {
      expect(screen.getByRole('status').textContent).toContain('Static preview · Coding Tools is off')
      expect(create).not.toHaveBeenCalled()
      expect(frame.getAttribute('srcdoc')).not.toContain('<script')
      return
    }
    expect(frame.getAttribute('src')).toBe('blob:https://preview.invalid/team-prototype')
    expect(frame.getAttribute('srcdoc')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    const blob = create.mock.calls[0]![0]
    const bootstrap = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') resolve(reader.result)
        else reject(new Error('Expected text prototype preview'))
      }
      reader.onerror = () => { reject(reader.error ?? new Error('Could not read prototype preview')) }
      reader.readAsText(blob)
    })
    const payload = bootstrap.match(/text\("([A-Za-z0-9+/=]+)"\)/)?.[1]
    expect(payload).toBeDefined()
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(payload!), character => character.charCodeAt(0)))
    expect(JSON.parse(decoded)).toEqual({ html, assets: [] })
  })

  it.each([
    { enabled: false },
    { enabled: true, failure: 'Invalid delivery state' },
    { enabled: true, delivery: { version: 1 as const, round: 1 } },
  ])('keeps the legacy proposal readable without offering a rejected decision when %j', (state) => {
    const { decide } = setup({ team: { revision: 3, members: [member], ...state,
      review: { revision: 2, status: 'pending', content: 'Historical requirements' } }, canDecide: true })
    expect(screen.getByText('Historical requirements')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Confirm requirements' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Request changes' })).toBeNull()
    expect(decide).not.toHaveBeenCalled()
  })

  it.each([{ enabled: false }, { enabled: true, failure: 'Invalid delivery state' }])(
    'keeps the staged proposal readable without decisions when %j', (state) => {
      setup({ team: { revision: 3, members: [member], ...state,
        review: { stage: 'architecture', revision: 2, status: 'pending', content: 'Architecture package' } }, canDecide: true })
      expect(screen.getByText('Architecture package')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Confirm architecture' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Revise architecture' })).toBeNull()
    })

  it('shows staged artifacts in full, keeps diagrams static and confirms the displayed architecture revision', async () => {
    const html = `<html><body>${'Full diagram. '.repeat(500)}<p>Diagram ending</p></body></html>`
    const preview = vi.fn<TeamWorkspaceProps['renderFactorySlot']>().mockReturnValue(null)
    const { decide } = setup({
      team: { enabled: true, revision: 9, members: [member], review: {
        stage: 'architecture', revision: 7, content: 'Architecture explanation', status: 'pending',
        artifacts: [
          { kind: 'product-architecture', memberId: member.id, title: 'Product diagram', html },
          { kind: 'project-architecture', memberId: member.id, title: 'Project diagram', html },
          { kind: 'technical-architecture', memberId: member.id, title: 'Technical diagram', html },
        ],
      } }, renderFactorySlot: preview,
    })
    expect(screen.getByRole('heading', { name: 'Architecture review' })).toBeTruthy()
    expect(preview.mock.calls.filter(([key]) => key === 'document.html.inline')).toHaveLength(3)
    for (const [, input] of preview.mock.calls.filter(([key]) => key === 'document.html.inline')) expect(input).toMatchObject({ html, interactive: false })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm architecture' }))
    await waitFor(() => { expect(decide).toHaveBeenCalledExactlyOnceWith(9, 7, 'approve') })
    fireEvent.click(screen.getAllByRole('button', { name: 'Expand preview' })[0]!)
    expect(screen.getByRole('dialog', { name: 'Product diagram' })).toBeTruthy()
    expect(preview.mock.calls.findLast(([key]) => key === 'document.html.inline')?.[1]).toMatchObject({ html, interactive: false })
  })

  it('retains approved architecture and prototype while displaying all three final acceptance reports', () => {
    const architecture = { stage: 'architecture' as const, revision: 2, status: 'approved' as const, content: 'Approved architecture',
      artifacts: [{ kind: 'product-architecture' as const, memberId: member.id, title: 'Saved diagram', html: '<p>Saved architecture</p>' }] }
    const prototype = { stage: 'prototype' as const, revision: 4, baseRevision: 2, status: 'approved' as const, content: 'Approved prototype',
      artifacts: [{ kind: 'prototype' as const, memberId: member.id, title: 'Saved prototype', html: '<p>Full prototype</p>' }] }
    const preview = vi.fn<TeamWorkspaceProps['renderFactorySlot']>().mockReturnValue(null)
    setup({ team: { enabled: true, revision: 6, members: [member], delivery: { version: 1, round: 3, architecture, prototype },
      review: { stage: 'acceptance', revision: 6, baseRevision: 4, deliveryRound: 3, status: 'pending', content: 'Delivery ready',
        reports: ['product', 'project', 'architecture'].map(area => ({ area, memberId: member.id,
          taskId: `accept-${area}`, result: 'passed', content: `Evidence for ${area}` })) as
            NonNullable<NonNullable<TeamWorkspaceProps['team']['review']>['reports']>,
      } }, renderFactorySlot: preview })
    expect(screen.getByText('Approved architecture')).toBeTruthy()
    expect(screen.getByText('Approved prototype')).toBeTruthy()
    for (const area of ['product', 'project', 'architecture']) expect(screen.getByText(`Evidence for ${area}`)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Confirm delivery' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Return for repair' })).toBeTruthy()
    const prototypeInput = preview.mock.calls.find(([, input]) => 'html' in input && input.html === '<p>Full prototype</p>')?.[1]
    expect(prototypeInput).toHaveProperty('interactive', true)
  })

  it('replaces an expanded prototype when its review revision changes and keeps full HTML behind the preference-gated renderer', () => {
    const html = `<h1>Prototype</h1>${'<button>Continue</button>'.repeat(250)}<p>Prototype ending</p>`
    const preview = vi.fn<TeamWorkspaceProps['renderFactorySlot']>().mockReturnValue(null)
    const team: TeamWorkspaceProps['team'] = { enabled: true, revision: 5, members: [member], review: {
      stage: 'prototype', revision: 5, baseRevision: 3, content: 'Prototype explanation', status: 'pending',
      artifacts: [{ kind: 'prototype', memberId: member.id, title: 'Complete prototype', html }],
    } }
    const { props, rerender } = setup({ team, renderFactorySlot: preview })
    expect(screen.getByRole('button', { name: 'Confirm prototype' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Expand preview' }))
    expect(screen.getByRole('dialog', { name: 'Complete prototype' })).toBeTruthy()
    expect(preview.mock.calls.findLast(([key]) => key === 'document.html.inline')?.[1]).toMatchObject({ html, interactive: true })
    rerender(<TeamWorkspace {...props} team={{ ...team, revision: 6, review: { ...team.review!, revision: 6,
      artifacts: [{ kind: 'prototype', memberId: member.id, title: 'Revised prototype', html: '<p>Revised</p>' }] } }} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Revised prototype' })).toBeTruthy()
    expect(preview.mock.calls.findLast(([key]) => key === 'document.html.inline')?.[1]).toMatchObject({
      html: '<p>Revised</p>', documentId: 'team-review-6-prototype', interactive: true,
    })
  })

  it.each([
    ['architecture', 'Revise architecture'], ['prototype', 'Revise prototype'], ['acceptance', 'Return for repair'],
  ] as const)('returns %s against the displayed workspace and review revisions', async (stage, label) => {
    const { decide } = setup({ team: { enabled: true, revision: 12, members: [member], review: {
      stage, revision: 8, status: 'pending', content: 'Review package',
    } } })
    fireEvent.click(screen.getByRole('button', { name: label }))
    fireEvent.change(screen.getByLabelText('Requested changes'), { target: { value: '  Repair this package  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }))
    await waitFor(() => { expect(decide).toHaveBeenCalledExactlyOnceWith(12, 8, 'request_changes', 'Repair this package') })
  })
  it('keeps the full proposal and revisioned approval controls in main Chat with a request lock', async () => {
    const pending = Promise.withResolvers<string | null>()
    const decide = vi.fn<TeamWorkspaceProps['decide']>().mockReturnValue(pending.promise)
    const props: TeamChatContentProps = {
      rootId, team: { enabled: true, revision: 4, members: [member], review: {
        revision: 2, content: `## Complete requirements\n\n${'Detailed scope. '.repeat(300)}\n\nFinal acceptance criteria`, status: 'pending',
      } },
      activity: { phase: 'ready', entries: [], hasMore: false, loadingOlder: false },
      decide, canDecide: true, openSession: () => {}, retry: () => {}, loadOlder: () => {}, t: makeTranslate(en, commonEn),
    }
    const { rerender } = render(<TeamChatContent {...props} />)
    expect(screen.getByRole('heading', { name: 'Complete requirements' })).toBeTruthy()
    expect(screen.getByText(/Final acceptance criteria/)).toBeTruthy()
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm requirements' })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    expect(decide).toHaveBeenCalledExactlyOnceWith(4, 2, 'approve')
    expect(confirm.disabled).toBe(true)
    pending.resolve('Revision changed')
    expect((await screen.findByRole('alert')).textContent).toContain('Revision changed')
    rerender(<TeamChatContent {...props} canDecide={false} />)
    expect(screen.queryByRole('button', { name: 'Confirm requirements' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Request changes' })).toBeNull()
    expect(screen.getByText(/Final acceptance criteria/)).toBeTruthy()
  })

  it.each(['approved', 'changes-requested'] as const)('removes %s requirements from Chat while keeping settled details available', (status) => {
    const review = { revision: 2, content: 'Settled requirements', status }
    const props: TeamChatContentProps = {
      rootId, team: { enabled: true, revision: 4, members: [member], review },
      activity: { phase: 'ready', entries: [], hasMore: false, loadingOlder: false },
      decide: vi.fn().mockResolvedValue(null), canDecide: true, openSession: () => {}, retry: () => {}, loadOlder: () => {},
      dialogue: false, t: makeTranslate(en, commonEn),
    }
    const { rerender } = render(<TeamChatContent {...props} team={{ ...props.team, review: { ...review, status: 'pending' } }} />)
    expect(screen.getByText('Settled requirements')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Confirm requirements' })).toBeTruthy()
    rerender(<TeamChatContent {...props} />)
    expect(screen.queryByText('Settled requirements')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Confirm requirements' })).toBeNull()
    rerender(<DeliveryReviews team={props.team} decide={props.decide} canDecide={false} t={props.t} mode="settled" />)
    expect(screen.getByText('Settled requirements')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Confirm requirements' })).toBeNull()
  })

  it('keeps approved baselines out of Chat while a later review remains pending', () => {
    const architecture = { stage: 'architecture' as const, revision: 2, status: 'approved' as const, content: 'Approved architecture' }
    const prototype = { stage: 'prototype' as const, revision: 4, status: 'approved' as const, content: 'Approved prototype' }
    const props: TeamChatContentProps = {
      rootId, team: { enabled: true, revision: 6, members: [member], delivery: { version: 1, round: 3, architecture, prototype },
        review: { stage: 'acceptance', revision: 6, status: 'pending', content: 'Delivery ready' } },
      activity: { phase: 'ready', entries: [], hasMore: false, loadingOlder: false },
      decide: vi.fn().mockResolvedValue(null), canDecide: true, openSession: () => {}, retry: () => {}, loadOlder: () => {},
      dialogue: false, t: makeTranslate(en, commonEn),
    }
    const { rerender } = render(<TeamChatContent {...props} />)
    expect(screen.queryByText('Approved architecture')).toBeNull()
    expect(screen.queryByText('Approved prototype')).toBeNull()
    expect(screen.getByText('Delivery ready')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Confirm delivery' })).toBeTruthy()
    rerender(<DeliveryReviews team={props.team} decide={props.decide} canDecide={false} t={props.t} mode="settled" />)
    expect(screen.getByText('Approved architecture')).toBeTruthy()
    expect(screen.getByText('Approved prototype')).toBeTruthy()
    expect(screen.queryByText('Delivery ready')).toBeNull()
  })

  it('submits requested changes from main Chat against the displayed proposal revision', async () => {
    const decide = vi.fn<TeamWorkspaceProps['decide']>().mockResolvedValue(null)
    render(<TeamChatContent rootId={rootId} team={{ enabled: true, revision: 5, members: [member],
      review: { revision: 3, content: 'Scope to review', status: 'pending' } }}
    activity={{ phase: 'ready', entries: [], hasMore: false, loadingOlder: false }} decide={decide} canDecide
    openSession={() => {}} retry={() => {}} loadOlder={() => {}} t={makeTranslate(en, commonEn)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Request changes' }))
    fireEvent.change(screen.getByLabelText('Requested changes'), { target: { value: '  Include mobile layout  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }))
    await waitFor(() => { expect(decide).toHaveBeenCalledExactlyOnceWith(5, 3, 'request_changes', 'Include mobile layout') })
  })

  it('shows member dialogue by role in chronological order with Markdown and readable execution state', () => {
    const architectId = 'architect-session' as SessionId
    const product = { ...member, name: 'Alice', role: 'Product manager', sessionId: childId, started: true }
    const architect = { ...member, id: 'architect' as TeamMemberId, name: 'Bob', role: 'Architect', sessionId: architectId, started: true }
    const members: MemberRow[] = [product, architect].map(config => ({ config, modelLabel: 'Model A', state: 'running', unavailable: false }))
    const entries: TeamActivityEntry[] = [
      { sourceSessionId: architectId, senderSessionId: architectId, seq: 8, time: 8_000, kind: 'message', text: '## API design\n\n**Use pagination**' },
      { sourceSessionId: architectId, seq: 7, time: 7_000, kind: 'execution', executionState: 'running', text: 'Turn 1 started' },
      { sourceSessionId: rootId, senderSessionId: rootId, seq: 6, time: 6_000, kind: 'message', text: 'Root response already shown' },
      { sourceSessionId: rootId, senderSessionId: childId, recipientSessionId: rootId, seq: 5, time: 5_000, kind: 'message', text: '- Login\n- Accounts' },
      { sourceSessionId: rootId, recipientSessionId: childId, seq: 4, time: 4_000, kind: 'assignment', text: '{"deliveryToken":"private"}' },
      { sourceSessionId: childId, senderSessionId: childId, recipientSessionId: architectId, seq: 3, time: 3_000, kind: 'message', text: 'Please check the endpoints.' },
      { sourceSessionId: rootId, senderSessionId: architectId, seq: 2, time: 2_000, kind: 'execution', text: 'Runtime settlement summary' },
    ]
    const openSession = vi.fn<TeamWorkspaceProps['openSession']>()
    const { container } = render(<Activity rootId={rootId} members={members} conversation
      activity={{ phase: 'ready', entries: Object.freeze(entries), hasMore: false, loadingOlder: false }}
      openSession={openSession} retry={() => {}} loadOlder={() => {}} t={makeTranslate(en, commonEn)} />)
    expect(container.querySelectorAll('strong')[0]?.textContent).toBe('Product manager:')
    expect(screen.getByText('To Architect')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'API design' })).toBeTruthy()
    expect(screen.getByText('Use pagination').tagName).toBe('STRONG')
    expect(screen.getByText('Login').tagName).toBe('LI')
    expect(Array.from(container.querySelectorAll('[data-source-seq]'), row => row.getAttribute('data-source-seq'))).toEqual(['3', '5', '7', '8'])
    expect(screen.getByText('Working')).toBeTruthy()
    expect(screen.queryByText('Turn 1 started')).toBeNull()
    expect(screen.queryByText('Root response already shown')).toBeNull()
    expect(screen.queryByText('Runtime settlement summary')).toBeNull()
    expect(container.textContent).not.toContain('deliveryToken')
    expect(container.querySelector('[data-team-activity-scroll]')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: 'Open source conversation' })[0]!)
    expect(openSession).toHaveBeenCalledExactlyOnceWith(childId)
    expect(entries[0]?.seq).toBe(8)
  })

  it('keeps member dialogue in half-open message intervals with pagination only at the first interval', () => {
    const loadOlder = vi.fn()
    const retry = vi.fn()
    const props = { rootId, members: [{ config: { ...member, sessionId: childId, started: true } }], conversation: true,
      activity: { phase: 'error' as const, error: 'Disconnected', entries: [
        { sourceSessionId: childId, seq: 4, time: 7_000, kind: 'message' as const, text: 'After the root reply' },
        { sourceSessionId: childId, seq: 3, time: 5_000, kind: 'message' as const, text: 'At the root reply time' },
        { sourceSessionId: childId, seq: 2, time: 3_000, kind: 'message' as const, text: 'Before the root reply' },
      ], hasMore: true, loadingOlder: false }, openSession: () => {}, loadOlder, retry, t: makeTranslate(en, commonEn) }
    const { container, rerender } = render(<Activity {...props} window={{ first: true, from: 1_000, until: 5_000 }} />)
    expect(screen.getByText('Before the root reply')).toBeTruthy()
    expect(screen.queryByText('At the root reply time')).toBeNull()
    expect(screen.queryByText('After the root reply')).toBeNull()
    expect(container.querySelector('[data-team-activity-scroll]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Load older activity' }))
    expect(loadOlder).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledOnce()
    rerender(<Activity {...props} window={{ first: false, from: 5_000 }} />)
    expect(screen.getByText('At the root reply time')).toBeTruthy()
    expect(screen.getByText('After the root reply')).toBeTruthy()
    expect(screen.queryByText('Before the root reply')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Load older activity' })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('distinguishes members sharing a role by their complete names', () => {
    const peerId = 'peer-session' as SessionId
    const members: MemberRow[] = [
      { ...member, sessionId: childId, started: true },
      { ...member, id: 'peer-member' as TeamMemberId, name: 'Blair', sessionId: peerId, started: true },
    ].map(config => ({ config, modelLabel: 'Model A', state: 'idle', unavailable: false }))
    render(<Activity rootId={rootId} members={members} conversation
      activity={{ phase: 'ready', entries: [{ sourceSessionId: childId, senderSessionId: childId, seq: 1,
        time: 1_000, kind: 'message', text: 'Evidence checked.' }], hasMore: false, loadingOlder: false }}
      openSession={() => {}} retry={() => {}} loadOlder={() => {}} t={makeTranslate(en, commonEn)} />)
    expect(screen.getByText(`Researcher (${name}):`)).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'Participant' })).toBeNull()
  })

  it('renders proposal and peer Markdown with safe links and keeps decision controls outside the document window', () => {
    const content = '## Requirements draft\n\n**Confirm scope**\n\n- Login\n- User management\n\n[unsafe](javascript:alert(1))'
    const { container } = setup({
      team: { enabled: true, revision: 1, members: [member], review: { revision: 1, status: 'pending', content } },
      activity: { phase: 'ready', entries: [{ sourceSessionId: rootId, seq: 1, time: 1_802_000_000_000,
        kind: 'message', text: '### Peer proposal\n\nPlease review **this scope**.\n\n<script>alert(1)</script>' }], hasMore: false, loadingOlder: false },
    })
    const proposal = screen.getByRole('heading', { name: 'Requirements draft' })
    expect(proposal.closest('[data-team-review-document]')).not.toBeNull()
    expect(screen.getByText('Confirm scope').tagName).toBe('STRONG')
    expect(screen.getByRole('button', { name: 'Confirm requirements' }).closest('[data-team-review-document]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Request changes' }).closest('[data-team-review-document]')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Peer proposal' }).closest('[data-team-activity-scroll]')).not.toBeNull()
    expect(screen.getByText('this scope').tagName).toBe('STRONG')
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
  })

  it('shows oldest messages first and newest last without mutating history, including after participant filtering', () => {
    const entries: TeamActivityEntry[] = [
      { sourceSessionId: childId, seq: 3, time: 1_802_000_000_003, kind: 'message', text: 'Newest', senderSessionId: childId, recipientSessionId: rootId },
      { sourceSessionId: rootId, seq: 2, time: 1_802_000_000_002, kind: 'execution', text: 'Middle', executionState: 'completed' },
      { sourceSessionId: rootId, seq: 1, time: 1_802_000_000_001, kind: 'message', text: 'Oldest', senderSessionId: rootId, recipientSessionId: childId },
    ]
    const { container, openSession } = setup({
      members: [{ config: { ...member, sessionId: childId, started: true }, modelLabel: 'Model A', state: 'completed', unavailable: false }],
      activity: { phase: 'ready', entries: Object.freeze(entries), hasMore: false, loadingOlder: false },
    })
    const rows = () => Array.from(container.querySelectorAll('[data-source-seq]'))
    expect(rows().map(row => row.getAttribute('data-source-seq'))).toEqual(['1', '2', '3'])
    expect(entries.map(entry => entry.seq)).toEqual([3, 2, 1])
    expect(within(rows()[0]! as HTMLElement).getByText(`General manager → ${name}`)).toBeTruthy()
    fireEvent.click(within(rows()[2]! as HTMLElement).getByRole('button', { name: 'Open source conversation' }))
    expect(openSession).toHaveBeenCalledExactlyOnceWith(childId)
    fireEvent.change(screen.getByRole('combobox', { name: 'Participant' }), { target: { value: childId } })
    expect(rows().map(row => row.getAttribute('data-source-seq'))).toEqual(['1', '3'])
  })

  it('keeps retained messages, failure feedback and retry outside the scroll window with older history at the top', () => {
    const { container, props, rerender, retry } = setup({ activity: {
      phase: 'error', error: 'Disconnected', entries: [{ sourceSessionId: rootId, seq: 1, time: 1_802_000_000_001, kind: 'message', text: 'Retained message' }],
      hasMore: true, loadingOlder: false,
    } })
    const scroll = container.querySelector('[data-team-activity-scroll]')
    expect(scroll).not.toBeNull()
    expect(screen.getByRole('alert').closest('[data-team-activity-scroll]')).toBeNull()
    const retryButton = screen.getByRole('button', { name: 'Retry' })
    expect(retryButton.closest('[data-team-activity-scroll]')).toBeNull()
    fireEvent.click(retryButton)
    expect(retry).toHaveBeenCalledOnce()
    expect(scroll?.contains(screen.getByText('Retained message'))).toBe(true)
    const older = screen.getByRole<HTMLButtonElement>('button', { name: 'Load older activity' })
    expect(older.compareDocumentPosition(screen.getByText('Retained message')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(older)
    expect(props.loadOlder).toHaveBeenCalledOnce()
    rerender(<TeamWorkspace {...props} activity={{ ...props.activity, loadingOlder: true }} />)
    expect(older.disabled).toBe(true)
  })

  it('starts at the latest messages and follows only while the reader is near the bottom', () => {
    const geometry = activityScrollGeometry(1_000, 200)
    const first: TeamActivityEntry = { sourceSessionId: rootId, seq: 1, time: 1_802_000_000_001, kind: 'message', text: 'First' }
    const { container, props, rerender } = setup({ activity: { phase: 'ready', entries: [first], hasMore: false, loadingOlder: false } })
    const scroller = container.querySelector<HTMLElement>('[data-team-activity-scroll]')!
    expect(scroller).not.toBeNull()
    expect(scroller.scrollTop).toBe(800)
    scroller.scrollTop = 790
    fireEvent.scroll(scroller)
    geometry.height = 1_100
    rerender(<TeamWorkspace {...props} activity={{ ...props.activity, entries: [{ ...first, seq: 2, text: 'Second' }, first] }} />)
    expect(scroller.scrollTop).toBe(900)
    scroller.scrollTop = 180
    fireEvent.scroll(scroller)
    geometry.height = 1_200
    rerender(<TeamWorkspace {...props} activity={{ ...props.activity, entries: [{ ...first, seq: 3, text: 'Third' }, first] }} />)
    expect(scroller.scrollTop).toBe(180)
    expect(container.scrollTop).toBe(0)
  })

  it('preserves the reading anchor when earlier messages are loaded', () => {
    const geometry = activityScrollGeometry(1_000, 200)
    const recent: TeamActivityEntry = { sourceSessionId: rootId, seq: 2, time: 1_802_000_000_002, kind: 'message', text: 'Recent' }
    const { container, props, rerender } = setup({ activity: { phase: 'ready', entries: [recent], hasMore: true, loadingOlder: false } })
    const scroller = container.querySelector<HTMLElement>('[data-team-activity-scroll]')!
    expect(scroller).not.toBeNull()
    scroller.scrollTop = 120
    fireEvent.scroll(scroller)
    rerender(<TeamWorkspace {...props} activity={{ ...props.activity, loadingOlder: true }} />)
    expect(scroller.scrollTop).toBe(120)
    geometry.height = 1_400
    rerender(<TeamWorkspace {...props} activity={{ ...props.activity, entries: [recent, { ...recent, seq: 1, text: 'Earlier' }] }} />)
    expect(scroller.scrollTop).toBe(520)
    expect(Array.from(scroller.querySelectorAll('[data-source-seq]'), row => row.getAttribute('data-source-seq'))).toEqual(['1', '2'])
  })
})

describe('Team workspace', () => {
  const finance = { id: 'finance' as TeamDepartmentId, name: 'Finance', responsibilities: 'Reconcile accounts' }
  const financeAgent = { ...member, departmentId: finance.id }
  const payrollAgent = { ...member, id: 'payroll' as TeamMemberId, name: 'Blair', role: 'Payroll', model: alternative,
    enabled: false, departmentId: finance.id }

  it('keeps company policy separate from manager settings and retains a failed draft until cancelled', async () => {
    const initial = { enabled: true, members: [member], manager: { instructions: 'Coordinate delivery.' } }
    const { save, props, rerender } = setupSettings(modelGroups, {
      settings: { status: 'ready', value: initial, revision: 4, writable: true, base: null, user: null },
    })
    save.mockResolvedValueOnce('failed')
    const company = within(screen.getByRole('form', { name: 'Company policy' }))
    const instructions = company.getByLabelText<HTMLTextAreaElement>('Company instructions')
    fireEvent.change(instructions, { target: { value: '  Verify shared records.  ' } })
    fireEvent.change(company.getByLabelText('Company knowledge and references'), { target: { value: 'Use the records register.' } })
    fireEvent.click(company.getByRole('button', { name: 'Save company policy' }))
    await waitFor(() => { expect(company.getByRole('alert').textContent).toContain('Could not save') })
    expect(instructions.value).toBe('  Verify shared records.  ')
    fireEvent.click(company.getByRole('button', { name: 'Save company policy' }))
    await waitFor(() => { expect(save).toHaveBeenLastCalledWith(4, { ...initial,
      company: { instructions: 'Verify shared records.', knowledge: 'Use the records register.' } }) })
    await waitFor(() => { expect(company.getByRole<HTMLButtonElement>('button', { name: 'Save company policy' }).disabled).toBe(true) })
    fireEvent.change(instructions, { target: { value: 'Draft only' } })
    const latest = { ...initial, company: { instructions: 'Latest shared records policy.' } }
    rerender(<TeamSettings {...props} settings={{ ...props.settings, revision: 5, value: latest }} />)
    expect(instructions.value).toBe('Draft only')
    expect(company.getByRole('alert').textContent).toContain('Settings changed')
    expect(company.getByRole<HTMLButtonElement>('button', { name: 'Save company policy' }).disabled).toBe(true)
    fireEvent.click(company.getByRole('button', { name: 'Cancel' }))
    expect(instructions.value).toBe(latest.company.instructions)
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('saves department guidance, references and credentials separately from its public roster entry', async () => {
    const template = { id: 'reconcile', version: 7, name: 'Reconcile', xml: '<definitions />' }
    const initial = { enabled: true, members: [financeAgent], departments: [finance], templates: [template] }
    const { save } = setupDepartmentSettings(modelGroups, {
      settings: { status: 'ready', value: initial, revision: 4, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Finance' }))
    const department = within(screen.getByRole('dialog', { name: 'Edit department' }))
    fireEvent.click(department.getByRole('tab', { name: 'Guidance' }))
    fireEvent.change(department.getByLabelText('Department instructions'), { target: { value: 'Review accruals.' } })
    fireEvent.change(department.getByLabelText('Department knowledge and references'), { target: { value: 'Read the journal.' } })
    fireEvent.change(department.getByLabelText('Acceptance criteria'), { target: { value: 'Account for differences.' } })
    fireEvent.click(department.getByRole('checkbox', { name: /Reconcile.*7/ }))
    fireEvent.click(department.getByRole('tab', { name: 'Resources' }))
    fireEvent.click(department.getByRole('button', { name: 'Add MCP service' }))
    const service = within(screen.getByRole('dialog', { name: 'Add MCP service' }))
    fireEvent.click(service.getByRole('button', { name: 'HTTP' }))
    fireEvent.change(service.getByRole('textbox', { name: /^Service name/ }), { target: { value: 'ledger' } })
    fireEvent.change(service.getByLabelText('Service URL'), { target: { value: 'https://example.com/mcp' } })
    fireEvent.change(service.getByLabelText('HTTP API key'), { target: { value: 'test-department-key' } })
    fireEvent.click(service.getByRole('button', { name: 'Confirm' }))
    fireEvent.click(department.getByRole('button', { name: 'Save department' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    const [revision, settings, keys] = save.mock.calls[0]!
    expect(revision).toBe(4)
    expect(settings.departments).toEqual([finance])
    expect(settings.members).toEqual([financeAgent])
    expect(settings.departmentProfiles).toEqual([{ departmentId: finance.id, instructions: 'Review accruals.',
      knowledge: 'Read the journal.', acceptanceCriteria: 'Account for differences.',
      workflows: [{ templateId: template.id, version: template.version }], capabilities: { skills: [], mcp: [expect.objectContaining({
        name: 'ledger', headers: JSON.stringify({ Authorization: `Bearer \${credential:${keys?.[0]?.reference}}` }),
      })] } }])
    expect(keys?.[0]?.value).toBe('test-department-key')
    expect(JSON.stringify(settings)).not.toContain('test-department-key')
  })

  it('previews inherited instructions and disabled personal overrides without saving flattened member settings', async () => {
    const skill = { name: 'audit', enabled: true, description: 'Audit evidence',
      files: { 'SKILL.md': btoa('---\nname: audit\ndescription: Audit evidence\n---\nReview evidence.\n') } }
    const employee = { ...financeAgent, capabilities: { skills: [{ ...skill, enabled: false }], mcp: [] } }
    const initial = { enabled: true, members: [employee], departments: [finance],
      company: { instructions: 'Check shared records.' }, departmentProfiles: [{ departmentId: finance.id,
        instructions: 'Review accruals.', capabilities: { skills: [skill], mcp: [] } }] }
    const { save } = setupDepartmentSettings(modelGroups, {
      settings: { status: 'ready', value: initial, revision: 5, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }))
    expect(screen.getByLabelText<HTMLTextAreaElement>('Instructions').value).toBe(member.instructions)
    const effective = screen.getByLabelText<HTMLTextAreaElement>('Effective instructions').value
    expect(effective).toMatch(/Check shared records\.[\s\S]*Review accruals\./u)
    expect(effective).toContain(member.instructions)
    const personal = screen.getByLabelText<HTMLTextAreaElement>('Instructions')
    fireEvent.change(personal, { target: { value: '' } })
    fireEvent.click(screen.getByRole('tab', { name: 'Resources' }))
    const effectiveResources = within(screen.getByRole('region', { name: 'Effective resources' }))
    expect(effectiveResources.getByText('Personal override of Finance')).toBeTruthy()
    expect(effectiveResources.getByText('Disabled', { exact: true })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }))
    fireEvent.change(personal, { target: { value: member.instructions } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledExactlyOnceWith(5, initial) })
  })

  it('shows department resources for a blank employee draft before a model is selected', () => {
    const inherited: MemberMcp = { name: 'ledger', enabled: true, transport: 'stdio', command: 'ledger', args: [], cwd: '',
      env: '{}', url: '', headers: '{}', timeoutMs: 60_000 }
    setupDepartmentSettings([], {
      settings: { status: 'ready', value: { enabled: true, members: [financeAgent], departments: [finance],
        departmentProfiles: [{ departmentId: finance.id, capabilities: { skills: [], mcp: [inherited] } }] },
      revision: 4, writable: true, base: null, user: null },
    })
    const department = within(screen.getByRole('region', { name: 'Finance' }))
    fireEvent.click(department.getByRole('button', { name: 'Add member' }))
    const editor = within(screen.getByRole('dialog', { name: 'Add agent' }))
    expect(editor.getByLabelText<HTMLInputElement>('Name').value).toBe('')
    fireEvent.click(editor.getByRole('tab', { name: 'Resources' }))
    const effective = within(editor.getByRole('region', { name: 'Effective resources' }))
    expect(effective.getByText('ledger')).toBeTruthy()
    expect(effective.getByText('Department · Finance')).toBeTruthy()
    expect(editor.getByRole<HTMLButtonElement>('button', { name: 'Save member' }).disabled).toBe(true)
  })

  it.each(['stdio', 'http'] as const)('saves department credentials only when the selected %s transport uses them', async (transport) => {
    const { save } = setupDepartmentSettings(modelGroups, {
      settings: { status: 'ready', value: { enabled: true, members: [financeAgent], departments: [finance] },
        revision: 4, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Finance' }))
    const department = within(screen.getByRole('dialog', { name: 'Edit department' }))
    fireEvent.click(department.getByRole('tab', { name: 'Resources' }))
    fireEvent.click(department.getByRole('button', { name: 'Add MCP service' }))
    const add = within(screen.getByRole('dialog', { name: 'Add MCP service' }))
    fireEvent.click(add.getByRole('button', { name: 'HTTP' }))
    fireEvent.change(add.getByRole('textbox', { name: /^Service name/ }), { target: { value: 'ledger' } })
    fireEvent.change(add.getByLabelText('Service URL'), { target: { value: 'https://example.com/mcp' } })
    fireEvent.change(add.getByLabelText('HTTP API key'), { target: { value: 'test-department-key' } })
    fireEvent.click(add.getByRole('button', { name: 'Confirm' }))

    fireEvent.click(department.getByRole('button', { name: 'Edit ledger' }))
    const edit = within(screen.getByRole('dialog', { name: 'Edit MCP service' }))
    const headers = edit.getByRole<HTMLTextAreaElement>('textbox', { name: /^Headers/ }).value
    const reference = headers.match(/\$\{credential:(TEAM_MCP_[a-f0-9]+)\}/u)?.[1]
    expect(reference).toBeTruthy()
    const token = `\${credential:${reference}}`
    fireEvent.click(edit.getByRole('button', { name: 'Standard input/output' }))
    fireEvent.change(edit.getByLabelText('Command'), { target: { value: 'ledger' } })
    fireEvent.change(edit.getByLabelText('Arguments (JSON array)'), { target: { value: JSON.stringify(['--api-key', token]) } })
    if (transport === 'http') {
      fireEvent.change(edit.getByRole('textbox', { name: /^Environment/ }), { target: { value: JSON.stringify({ API_KEY: token }) } })
      fireEvent.click(edit.getByRole('button', { name: 'HTTP' }))
      fireEvent.click(edit.getByRole('checkbox', { name: /remove.*authorization/i }))
    }
    fireEvent.click(edit.getByRole('button', { name: 'Confirm' }))
    fireEvent.click(department.getByRole('button', { name: 'Save department' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    const [, settings, keys] = save.mock.calls[0]!
    expect(settings.departmentProfiles?.[0]?.capabilities?.mcp[0]?.args).toEqual(['--api-key', token])
    expect(keys).toEqual(transport === 'stdio' ? [{ reference, value: 'test-department-key' }] : undefined)
  })

  it('keeps a referenced workflow version available until the department removes its reference', () => {
    const template = { id: 'reconcile', version: 7, name: 'Reconcile', xml: '<definitions />' }
    setupSettings(modelGroups, {
      settings: { status: 'ready', value: { enabled: true, members: [financeAgent], departments: [finance], templates: [template],
        departmentProfiles: [{ departmentId: finance.id, workflows: [{ templateId: template.id, version: template.version }] }] },
      revision: 4, writable: true, base: null, user: null },
      validateWorkflow: vi.fn().mockResolvedValue(null),
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Workflows' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Edit workflow' }).disabled).toBe(true)
    expect(screen.getByText('Remove department references before editing this version.')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Copy template' }).disabled).toBe(false)
  })

  it('creates a department and saves its responsibilities alongside the existing agent roster', async () => {
    const { save } = setupDepartmentSettings()
    fireEvent.click(screen.getByRole('tab', { name: 'Departments' }))
    expect(screen.getByText('No departments yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add department' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Add department' }))
    fireEvent.change(dialog.getByLabelText('Department name'), { target: { value: '  Finance  ' } })
    fireEvent.change(dialog.getByLabelText('Responsibilities'), { target: { value: '  Reconcile accounts  ' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save department' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    const [revision, settings] = save.mock.calls[0]!
    expect(revision).toBe(1)
    expect(settings.enabled).toBe(false)
    expect(settings.members).toEqual([member])
    expect(settings.departments).toHaveLength(1)
    expect(settings.departments?.[0]).toMatchObject({ name: 'Finance', responsibilities: 'Reconcile accounts' })
    expect(settings.departments?.[0]?.id).toBeTypeOf('string')
  })

  it('retains both employee links when renaming a department and preserves a stale edit', async () => {
    const { save, props, rerender } = setupDepartmentSettings(modelGroups, {
      settings: { status: 'ready', value: { enabled: true, members: [financeAgent, payrollAgent], departments: [finance] },
        revision: 7, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Departments' }))
    const department = within(screen.getByRole('tabpanel', { name: 'Departments' }))
    expect(department.getByRole('heading', { name })).toBeTruthy()
    expect(department.getByRole('heading', { name: 'Blair' })).toBeTruthy()
    expect(department.getByText('Disabled', { exact: true })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Finance' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Edit department' }))
    fireEvent.change(dialog.getByLabelText('Department name'), { target: { value: 'Accounting' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save department' }))
    await waitFor(() => { expect(save).toHaveBeenCalledExactlyOnceWith(7, { enabled: true,
      members: [financeAgent, payrollAgent], departments: [{ ...finance, name: 'Accounting' }] }) })

    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Finance' }))
    fireEvent.change(screen.getByLabelText('Responsibilities'), { target: { value: 'Draft responsibilities' } })
    rerender(<TeamSettings {...props} settings={{ ...props.settings, revision: 8 }} />)
    expect(screen.getByLabelText<HTMLTextAreaElement>('Responsibilities').value).toBe('Draft responsibilities')
    expect(screen.getByRole('alert').textContent).toContain('Settings changed')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save department' }).disabled).toBe(true)
  })

  it('blocks deleting a department with a disabled employee until its membership is cleared', async () => {
    const company = { instructions: 'Verify shared records.' }
    const departmentProfiles = [{ departmentId: finance.id, instructions: 'Review accruals.' }]
    const { save, props, rerender } = setupDepartmentSettings(modelGroups, {
      settings: { status: 'ready', value: { enabled: true, members: [member, payrollAgent], departments: [finance], company, departmentProfiles },
        revision: 3, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Departments' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete Finance' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Edit Blair' }))
    expect(screen.getByLabelText<HTMLSelectElement>('Department').value).toBe(finance.id)
    fireEvent.change(screen.getByLabelText('Department'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    const next = save.mock.calls[0]![1]
    expect(next.members[1]).not.toHaveProperty('departmentId')
    expect(next.members[1]?.model).toEqual(alternative)
    expect(next.departmentProfiles).toEqual(departmentProfiles)
    expect(next.company).toEqual(company)
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    rerender(<TeamSettings {...props} settings={{ ...props.settings, revision: 4, value: next }} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Departments' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete Finance' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete department' })).getByRole('button', { name: 'Delete department' }))
    await waitFor(() => { expect(save).toHaveBeenLastCalledWith(4, { ...next, departments: [], departmentProfiles: [] }) })
  })

  it('stages HTTP authorization outside the roster and retains it after a failed save', async () => {
    const { save } = setupDepartmentSettings()
    save.mockResolvedValueOnce('conflict')
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    fireEvent.click(screen.getByRole('tab', { name: 'Resources' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add MCP service' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Add MCP service' }))
    fireEvent.click(dialog.getByRole('button', { name: 'HTTP' }))
    fireEvent.change(dialog.getByRole('textbox', { name: /^Service name/ }), { target: { value: 'research-api' } })
    fireEvent.change(dialog.getByLabelText('Service URL'), { target: { value: 'https://example.com/mcp' } })
    fireEvent.change(dialog.getByLabelText('HTTP API key'), { target: { value: 'test-http-key' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }))
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    const first = save.mock.calls[0]!
    const key = first[2]?.[0]
    expect(key?.value).toBe('test-http-key')
    expect(key?.reference).toMatch(/^TEAM_MCP_[0-9a-f]{32}$/)
    expect(JSON.stringify(first[1])).not.toContain('test-http-key')
    expect(first[1].members[0]?.capabilities?.mcp[0]?.headers).toBe(JSON.stringify({ Authorization: `Bearer \${credential:${key?.reference}}` }))
    expect(within(screen.getByRole('dialog', { name: 'Edit agent' })).getByLabelText<HTMLInputElement>('Name').value).toBe(name)
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save member' }).disabled).toBe(false) })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(2) })
    expect(save.mock.calls[1]?.[2]).toEqual(first[2])
  })

  it('preserves existing authorization when its write-only key is left empty', async () => {
    const server: MemberMcp = { name: 'research-api', enabled: true, transport: 'streamable-http', command: '', args: [], env: '{}', cwd: '',
      url: 'https://example.com/mcp', headers: '{"Authorization":"Bearer ${credential:EXISTING_KEY}"}', timeoutMs: 60000 }
    const { save } = setupDepartmentSettings(modelGroups, {
      settings: { status: 'ready', value: { enabled: true, members: [{ ...member, capabilities: { skills: [], mcp: [server] } }] }, revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    fireEvent.click(screen.getByRole('tab', { name: 'Resources' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit research-api' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Edit MCP service' }))
    expect(dialog.getByLabelText<HTMLInputElement>('HTTP API key').value).toBe('')
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]).toHaveLength(2)
    expect(save.mock.calls[0]?.[1].members[0]?.capabilities?.mcp[0]).toEqual(server)
  })

  it('keeps skill toggles private to the member draft until saving and preserves their files', async () => {
    const skill = { name: 'audit', description: 'Review evidence', enabled: true,
      files: { 'SKILL.md': btoa('---\nname: audit\ndescription: Review evidence\n---\nReview the supplied evidence.\n') } }
    const { save } = setupDepartmentSettings(modelGroups, {
      settings: { status: 'ready', value: { enabled: true, members: [{ ...member, capabilities: { skills: [skill], mcp: [] } }] }, revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    fireEvent.click(screen.getByRole('tab', { name: 'Resources' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Enable audit' }))
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]?.capabilities?.skills).toEqual([{ ...skill, enabled: false }])
  })

  it('retains a stale member draft and prevents capability changes from being submitted', () => {
    const { props, rerender, save } = setupDepartmentSettings()
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Unsaved description' } })
    fireEvent.click(screen.getByRole('tab', { name: 'Resources' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add MCP service' }))
    rerender(<TeamSettings {...props} settings={{ ...props.settings, revision: 2 }} />)
    const dialog = within(screen.getByRole('dialog', { name: 'Add MCP service' }))
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Confirm' }).disabled).toBe(true)
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Add MCP service' })).toBeNull()
    expect(screen.getByLabelText<HTMLInputElement>('Description').value).toBe('Unsaved description')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add MCP service' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    expect(save).not.toHaveBeenCalled()
  })

  it('edits member identity metadata without changing its stable id or model', async () => {
    const { save } = setupDepartmentSettings()
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    expect(screen.getByLabelText<HTMLInputElement>('Identifier').readOnly).toBe(true)
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Checks research evidence' } })
    fireEvent.click(screen.getByRole('switch', { name: 'Agent enabled' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]).toMatchObject({ ...member, description: 'Checks research evidence', enabled: false })
  })

  it('requires an available catalog model before adding a member', () => {
    const { save: configure } = setupDepartmentSettings([])
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }))
    fireEvent.change(within(screen.getByRole('dialog', { name: 'Add agent' })).getByLabelText('Name'), { target: { value: 'Blair' } })
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Researcher' } })
    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }))
    fireEvent.change(screen.getByLabelText('Instructions'), { target: { value: 'Check sources' } })
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save member' })
    expect(save.disabled).toBe(true)
    fireEvent.click(screen.getByRole('tab', { name: 'Basics' }))
    expect(screen.getByText('Configure a model in Settings, then select it here.')).toBeTruthy()
    fireEvent.click(save)
    expect(configure).not.toHaveBeenCalled()
  })

  it('saves a thinking effort only for the edited member', async () => {
    const colleague = { ...member, id: 'second-member' as TeamMemberId, name: 'Blair', model: alternative }
    const { save } = setupDepartmentSettings(reasoningGroups, {
      settings: { status: 'ready', value: { enabled: true, members: [member, colleague] },
        revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const effort = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Thinking effort' })
    expect(effort.value).toBe('')
    fireEvent.change(effort, { target: { value: 'high' } })
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members).toEqual([
      { ...member, model: { ...model, reasoningEffort: 'high' } }, colleague,
    ])
  })

  it('follows the model default when the thinking effort override is cleared', async () => {
    const configured: TeamMemberConfig = { ...member, model: {
      ...model, reasoningEffort: 'high' as NonNullable<TeamMemberConfig['model']['reasoningEffort']>,
    } }
    const { save } = setupDepartmentSettings(reasoningGroups, {
      settings: { status: 'ready', value: { enabled: false, members: [configured] },
        revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const effort = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Thinking effort' })
    expect(effort.value).toBe('high')
    fireEvent.change(effort, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]?.model).toEqual(model)
  })

  it('reads thinking effort choices from the selected provider and model', async () => {
    const groups = [
      { ...reasoningGroups[0]!, models: [
        { id: alternative.model, name: 'Another model', reasoning: { efforts: [{ id: 'wrong', name: 'Wrong route' }] } },
        ...reasoningGroups[0]!.models,
      ] },
      reasoningGroups[1]!,
    ]
    const { save } = setupDepartmentSettings(groups)
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const effort = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Thinking effort' })
    expect(Array.from(effort.options, option => option.text)).toEqual(['Use model default', 'Light', 'Thorough'])
    fireEvent.change(effort, { target: { value: 'high' } })
    fireEvent.click(screen.getByRole('button', { name: 'Model B' }))
    expect(effort.value).toBe('')
    expect(Array.from(effort.options, option => option.text)).toEqual(['Use model default', 'Maximum'])
    fireEvent.change(effort, { target: { value: 'max' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]?.model).toEqual({ ...alternative, reasoningEffort: 'max' })
  })

  it('disables thinking effort when the model supplies no levels', () => {
    setupDepartmentSettings()
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const effort = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Thinking effort' })
    expect(effort.disabled).toBe(true)
    expect(effort.value).toBe('')
    expect(Array.from(effort.options, option => option.text)).toEqual(['Use model default'])
    expect(screen.getByText('This model provides no adjustable thinking levels.')).toBeTruthy()
  })

  it.each([
    { label: 'known model', groups: reasoningGroups, disabled: false },
    { label: 'missing model', groups: [], disabled: false },
  ])('retains a saved unavailable thinking effort for a $label', async ({ groups, disabled }) => {
    const configured: TeamMemberConfig = { ...member, model: {
      ...model, reasoningEffort: 'legacy' as NonNullable<TeamMemberConfig['model']['reasoningEffort']>,
    } }
    const { save } = setupDepartmentSettings(groups, {
      settings: { status: 'ready', value: { enabled: false, members: [configured] },
        revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const effort = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Thinking effort' })
    expect(effort.disabled).toBe(disabled)
    expect(effort.value).toBe('legacy')
    expect(within(effort).getByRole<HTMLOptionElement>('option', { name: 'legacy (unavailable)' }).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Checks research evidence' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]).toEqual({ ...configured, description: 'Checks research evidence' })
  })

  it('allows clearing a saved thinking effort when a known model no longer supplies levels', async () => {
    const configured: TeamMemberConfig = { ...member, model: {
      ...model, reasoningEffort: 'high' as NonNullable<TeamMemberConfig['model']['reasoningEffort']>,
    } }
    const { save } = setupDepartmentSettings(modelGroups, {
      settings: { status: 'ready', value: { enabled: false, members: [configured] },
        revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const effort = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Thinking effort' })
    expect(effort.disabled).toBe(false)
    expect(Array.from(effort.options, option => option.value)).toEqual(['', 'high'])
    fireEvent.change(effort, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]?.model).toEqual(model)
  })

  it('preserves an existing unavailable model when editing other fields', async () => {
    const { save } = setupDepartmentSettings([])
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }))
    fireEvent.change(screen.getByLabelText('Instructions'), { target: { value: 'Check new sources' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledWith(1, { enabled: false, members: [{ ...member, instructions: 'Check new sources' }] }) })
  })

  it('saves an independent context window without changing another member or the model catalog', async () => {
    const colleague = { ...member, id: 'second-member' as TeamMemberId, name: 'Blair' }
    const { save } = setupDepartmentSettings(contextGroups, {
      settings: { status: 'ready', value: { enabled: true, members: [member, colleague] },
        revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const window = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Context window' })
    expect(Array.from(window.options, option => option.value)).toEqual(['', '128000', '256000', '512000', '1000000'])
    fireEvent.change(window, { target: { value: '128000' } })
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members).toEqual([
      { ...member, model: { ...model, contextBudget: { contextWindow: 128_000 } } }, colleague,
    ])
    expect(contextGroups[0]?.models[0]?.context.contextWindow).toBe(1_000_000)
  })

  it('follows the model default when the context window override is cleared', async () => {
    const configured: TeamMemberConfig = { ...member, model: { ...model, contextBudget: { contextWindow: 128_000 } } }
    const { save } = setupDepartmentSettings(contextGroups, {
      settings: { status: 'ready', value: { enabled: false, members: [configured] },
        revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const window = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Context window' })
    expect(window.value).toBe('128000')
    fireEvent.change(window, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]?.model).toEqual(model)
  })

  it('retains a nonstandard saved context window when editing other member fields', async () => {
    const configured: TeamMemberConfig = { ...member, model: { ...model, contextBudget: { contextWindow: 196_608 } } }
    const { save } = setupDepartmentSettings(contextGroups, {
      settings: { status: 'ready', value: { enabled: false, members: [configured] },
        revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const window = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Context window' })
    expect(window.value).toBe('196608')
    expect(within(window).getByRole('option', { name: '196608' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Checks research evidence' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]).toEqual({ ...configured, description: 'Checks research evidence' })
  })

  it('requires an explicit compatible context window after choosing a smaller model', async () => {
    const configured: TeamMemberConfig = { ...member, model: { ...model, contextBudget: { contextWindow: 128_000 } } }
    const { save } = setupDepartmentSettings(contextGroups, {
      settings: { status: 'ready', value: { enabled: false, members: [configured] },
        revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    fireEvent.click(screen.getByRole('button', { name: 'Model B' }))
    const window = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Context window' })
    expect(window.value).toBe('128000')
    expect(within(window).getByRole<HTMLOptionElement>('option', { name: '128K (unavailable)' }).disabled).toBe(true)
    expect(screen.getByText('Choose a compatible window or use the model default.')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save member' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    expect(save).not.toHaveBeenCalled()
    fireEvent.change(window, { target: { value: '32000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]?.model).toEqual({ ...alternative, contextBudget: { contextWindow: 32_000 } })
  })

  it('disables the context window without model capacity metadata', () => {
    setupDepartmentSettings()
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const window = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Context window' })
    expect(window.disabled).toBe(true)
    expect(Array.from(window.options, option => option.value)).toEqual([''])
    expect(screen.getByText('This model provides no adjustable context window.')).toBeTruthy()
  })

  it('disables the context window without a known output reservation', () => {
    const groups = [{ ...modelGroups[0]!, models: [{ id: model.model, name: 'Model A', context: { contextWindow: 128_000 } }] }]
    setupDepartmentSettings(groups)
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const window = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Context window' })
    expect(window.disabled).toBe(true)
    expect(Array.from(window.options, option => option.value)).toEqual([''])
    expect(screen.getByText('Configure the model output limit to select a context window.')).toBeTruthy()
  })

  it('retains a saved context window without metadata and allows explicitly clearing it', async () => {
    const configured: TeamMemberConfig = { ...member, model: { ...model, contextBudget: { contextWindow: 128_000 } } }
    const { save } = setupDepartmentSettings(modelGroups, {
      settings: { status: 'ready', value: { enabled: false, members: [configured] },
        revision: 1, writable: true, base: null, user: null },
    })
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const window = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Context window' })
    expect(window.value).toBe('128000')
    expect(window.disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Checks research evidence' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]?.model).toEqual(configured.model)
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Context window' }), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(2) })
    expect(save.mock.calls[1]?.[1].members[0]?.model).toEqual(model)
  })

  it('links a reserved assignment’s real source and guides roster editing to Settings', () => {
    const config = { ...member, sessionId: childId }
    const { openSession } = setup({
      team: { enabled: true, revision: 1, members: [config] },
      members: [{ config, modelLabel: 'Model A', state: 'waiting', unavailable: false }],
      activity: { phase: 'ready', entries: [{
        sourceSessionId: rootId, recipientSessionId: childId, seq: 3, time: 1_802_000_000_000,
        kind: 'assignment', text: 'Waiting for the research brief',
      }], hasMore: false, loadingOlder: false },
    })
    expect(screen.queryByRole('button', { name: 'Open conversation' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open source conversation' }))
    expect(openSession).toHaveBeenCalledExactlyOnceWith(rootId)
    expect(screen.queryByRole('button', { name: `Edit ${name}` })).toBeNull()
    expect(screen.getByText('Manage agents in Settings. Changes apply to new conversations.')).toBeTruthy()
  })

  it('lets a user explicitly use the global roster from an unconfigured conversation', () => {
    const applyDefaults = vi.fn<NonNullable<TeamWorkspaceProps['applyDefaults']>>().mockResolvedValue(null)
    setup({ team: { enabled: false, revision: 0, members: [] }, members: [], applyDefaults })
    fireEvent.click(screen.getByRole('button', { name: 'Use global agents' }))
    expect(applyDefaults).toHaveBeenCalledOnce()
  })

  it('requires explicit release of the request shown with its original revision', async () => {
    const recoveryRequestId = 'uncertain-assignment'
    const config = { ...member, sessionId: childId, started: true, recoveryRequestId }
    const releaseAssignment = vi.fn<NonNullable<TeamWorkspaceProps['releaseAssignment']>>().mockResolvedValue('Revision changed')
    const { props, rerender } = setup({
      team: { enabled: true, revision: 5, members: [config] },
      members: [{ config, modelLabel: 'Model A', state: 'idle', unavailable: false }],
      releaseAssignment,
    })
    fireEvent.click(screen.getByRole('button', { name: `Release assignment for ${name}` }))
    expect(screen.getByRole('dialog', { name: 'Release assignment' })).toBeTruthy()
    expect(releaseAssignment).not.toHaveBeenCalled()
    rerender(<TeamWorkspace {...props} team={{ ...props.team, revision: 6 }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Release assignment' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Revision changed')
    expect(releaseAssignment).toHaveBeenCalledExactlyOnceWith({ expectedRevision: 5, requestId: recoveryRequestId })
  })

  it('adds a member with the same role and a different configured model', async () => {
    const { save } = setupDepartmentSettings()
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }))
    fireEvent.change(within(screen.getByRole('dialog', { name: 'Add agent' })).getByLabelText('Name'), { target: { value: 'Blair' } })
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: member.role } })
    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }))
    fireEvent.change(screen.getByLabelText('Instructions'), { target: { value: 'Ask about missing data' } })
    fireEvent.click(screen.getByRole('tab', { name: 'Basics' }))
    fireEvent.click(screen.getByRole('button', { name: 'Model B' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }))
    expect(screen.getByLabelText<HTMLTextAreaElement>('Instructions').value).toBe('Ask about missing data')
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    const [revision, { members: roster }] = save.mock.calls[0]!
    expect(revision).toBe(1)
    expect(roster[0]).toEqual(member)
    expect(roster[1]).toMatchObject({ name: 'Blair', role: member.role, instructions: 'Ask about missing data', model: alternative })
    expect(roster[1]?.id).toBeTypeOf('string')
    expect(roster[1]?.id).not.toBe(member.id)
    expect(screen.getByText(name).textContent).toBe(name)
  })

  it('retains a visible error when an approved revision is stale', async () => {
    const decide = vi.fn<TeamWorkspaceProps['decide']>().mockResolvedValue('Revision changed')
    setup({
      team: { enabled: true, revision: 4, members: [member], review: { revision: 2, content: 'Review these requirements', status: 'pending' } },
      decide,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm requirements' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Revision changed')
    expect(decide).toHaveBeenCalledWith(4, 2, 'approve')
    expect(screen.getByText('Review these requirements').textContent).toBe('Review these requirements')
  })

  it('shows sender and recipient from a real source and opens its conversation', () => {
    const { openSession } = setup({
      members: [{ config: { ...member, sessionId: childId, started: true }, modelLabel: 'Model A', state: 'running', unavailable: false }],
      activity: { phase: 'ready', entries: [{
        sourceSessionId: childId, seq: 6, time: 1_802_000_000_000, kind: 'message',
        text: 'Please clarify the requirements.', senderSessionId: childId, recipientSessionId: rootId,
      }], hasMore: false, loadingOlder: false },
    })
    expect(screen.getByText(`${name} → General manager`).textContent).toBe(`${name} → General manager`)
    const entry = screen.getByText('Please clarify the requirements.').closest('li')
    expect(entry?.getAttribute('data-source-session')).toBe(childId)
    expect(entry?.getAttribute('data-source-seq')).toBe('6')
    expect(screen.queryByRole('button', { name: `Edit ${name}` })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open source conversation' }))
    expect(openSession.mock.calls).toEqual([[childId], [childId]])
  })

  it('retains the roster when history fails and offers retry', () => {
    const { retry } = setup({
      activity: { phase: 'error', entries: [], error: 'Disconnected', hasMore: false, loadingOlder: false },
    })
    expect(screen.getByRole('alert').textContent).toContain('Disconnected')
    expect(screen.getByText(name).textContent).toBe(name)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledOnce()
  })
})
