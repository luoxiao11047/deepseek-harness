// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SlotFactoryMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamMemberId, TeamWorkflowInstanceId } from '@deepseek-ai/dsh-team-workspace/types'
import { WorkflowRecovery, type WorkflowRecoveryProps } from '../src/client/WorkflowRecovery.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const child = 'member-session' as SessionId
const other = 'other-session' as SessionId
const memberId = 'member' as TeamMemberId
const taskId = '20' as NonNullable<WorkflowRecoveryProps['board']>['tasks'][number]['id']
const model = { provider: 'openai', model: 'old', contextBudget: { contextWindow: 32_000 } }
const managerModel = { provider: 'new-provider', model: 'new', reasoningEffort: 'high', contextBudget: { contextWindow: 128_000 } }
const setup = (overrides: Partial<WorkflowRecoveryProps> = {}) => {
  const retireWorkflowTask = vi.fn<NonNullable<WorkflowRecoveryProps['retireWorkflowTask']>>().mockResolvedValue({ ok: true, value: undefined })
  const selectMemberModel = vi.fn<NonNullable<WorkflowRecoveryProps['selectMemberModel']>>().mockResolvedValue({ ok: true, value: undefined })
  const recheckRecovery = vi.fn<NonNullable<WorkflowRecoveryProps['recheckRecovery']>>().mockResolvedValue({ ok: true, value: undefined })
  const props: WorkflowRecoveryProps = {
    team: {
      enabled: true, revision: 8, members: [],
      workflow: {
        id: 'flow' as TeamWorkflowInstanceId, status: 'returned', attempt: 2, data: {},
        template: { id: 'delivery', version: 1, name: 'Delivery', xml: '<definitions />' },
        graph: { nodes: [], edges: [] }, nodes: [],
      },
      workflowAssignments: [{ memberId, sessionId: child, taskId, attempt: 1, parentTaskId: '10' as typeof taskId }],
    },
    board: { enabled: true, tasks: [{ id: taskId, revision: 4, subject: 'Implement report', description: 'Keep existing evidence.',
      status: 'in_progress', ownerId: child, blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] }] },
    members: [{ sessionId: child, name: 'Developer', model, running: false }], managerModel,
    catalog: { status: 'ready', error: null, value: { groups: [{ id: 'new-provider', name: 'New provider', models: [{ id: 'new', name: 'New model',
      reasoning: { efforts: [{ id: 'low', name: 'Low' }] } }] }], failures: [], routableProviders: ['new-provider'], default: managerModel } },
    renderFactorySlot: () => null, t: makeTranslate(en, commonEn), retireWorkflowTask, selectMemberModel, recheckRecovery,
    ...overrides,
  }
  const view = render(<WorkflowRecovery {...props} />)
  fireEvent.click(screen.getByRole('button', { name: 'Review workflow recovery' }))
  return { ...view, props, retireWorkflowTask, selectMemberModel, recheckRecovery }
}

it('requires a separate confirmation and sends the displayed task and current attempt revisions', async () => {
  const { retireWorkflowTask } = setup()
  expect(screen.getByText('Implement report')).toBeTruthy()
  expect(screen.getByText('Parent task · 10')).toBeTruthy()
  expect(screen.getAllByText('openai/old')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Retire task 20' }))
  expect(retireWorkflowTask).not.toHaveBeenCalled()
  expect(screen.getByText('Keep existing evidence.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Confirm retirement' }))
  await waitFor(() => { expect(retireWorkflowTask).toHaveBeenCalledExactlyOnceWith({
    expectedRevision: 8, instanceId: 'flow', attempt: 2, taskId: '20', taskRevision: 4,
  }) })
})

it('refuses a confirmation if the displayed task revision changes before the user confirms', () => {
  const { props, rerender, retireWorkflowTask } = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Retire task 20' }))
  rerender(<WorkflowRecovery {...props} board={{ enabled: true, tasks: [{ ...props.board!.tasks[0]!, revision: 5 }] }} />)
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm retirement' })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(confirm)
  expect(retireWorkflowTask).not.toHaveBeenCalled()
})

it('retains a failed task and its confirmation when the server rejects retirement', async () => {
  const retireWorkflowTask = vi.fn<NonNullable<WorkflowRecoveryProps['retireWorkflowTask']>>()
    .mockResolvedValue({ ok: false, error: { code: 'TEAM_TASK_BLOCKED', message: 'A dependent appeared.' } })
  setup({ retireWorkflowTask })
  fireEvent.click(screen.getByRole('button', { name: 'Retire task 20' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm retirement' }))
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('A dependent appeared.') })
  expect(screen.getByText('Keep existing evidence.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Confirm retirement' })).toBeTruthy()
})

it('preserves a binding-owned unknown result after the dialog remounts with an empty task board', () => {
  setup({ board: { enabled: true, tasks: [] }, recoveryState: { unconfirmed: true, message: 'Unconfirmed write.' } })
  expect(screen.getByRole('alert').textContent).toContain('Unconfirmed write.')
  expect(screen.queryByText('Earlier assignments are settled. Resume the workflow when you are ready.')).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply general manager model to selected members' }).disabled).toBe(true)
})

it('keeps an unknown result and its recheck action with the fixed dialog footer controls', () => {
  setup({ recoveryState: { unconfirmed: true, message: 'Unconfirmed write.' } })
  const close = screen.getAllByRole('button', { name: 'Close' }).find(button => button.textContent === 'Close')
  const footer = close?.closest('[role="dialog"]')?.lastElementChild
  expect(footer).toBeInstanceOf(HTMLElement)
  expect(within(footer as HTMLElement).getByRole('alert').textContent).toContain('Unconfirmed write.')
  expect(within(footer as HTMLElement).getByRole('button', { name: 'Recheck current state' })).toBeTruthy()
})

it('observes a successful recheck performed in another source-bound panel', () => {
  const { props, rerender } = setup({ recoveryState: { unconfirmed: true, message: 'Unconfirmed write.' } })
  expect(screen.getByRole('alert').textContent).toContain('Unconfirmed write.')
  rerender(<WorkflowRecovery {...props} recoveryState={{ unconfirmed: false }} />)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retire task 20' }).disabled).toBe(false)
})

it('does not select any member automatically when the main model changes', () => {
  const { props, rerender, selectMemberModel } = setup()
  rerender(<WorkflowRecovery {...props} managerModel={{ provider: 'other', model: 'another' }} />)
  expect(screen.getByLabelText<HTMLInputElement>('Select Developer').checked).toBe(false)
  expect(selectMemberModel).not.toHaveBeenCalled()
})

it('stops a model batch after a result whose persistence is unconfirmed', async () => {
  const selectMemberModel = vi.fn<NonNullable<WorkflowRecoveryProps['selectMemberModel']>>()
    .mockResolvedValue({ ok: false, error: { code: 'subagent/model-selection-unconfirmed', message: 'Selection not confirmed.' } })
  setup({ selectMemberModel, members: [
    { sessionId: child, name: 'Developer', model, running: false }, { sessionId: other, name: 'Reviewer', model, running: false },
  ] })
  fireEvent.click(screen.getByLabelText('Select Developer'))
  fireEvent.click(screen.getByLabelText('Select Reviewer'))
  fireEvent.click(screen.getByRole('button', { name: 'Apply general manager model to selected members' }))
  await waitFor(() => { expect(screen.getAllByRole('alert').some(element => element.textContent?.includes('Selection not confirmed.'))).toBe(true) })
  expect(selectMemberModel).toHaveBeenCalledOnce()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply general manager model to selected members' }).disabled).toBe(true)
})

it('applies an individual catalog choice with supported reasoning and the member’s own budget', async () => {
  const { selectMemberModel } = setup({ renderFactorySlot: (key, input) => {
    if (key !== 'model.selection.catalog-picker') return null
    const { onSelect, disabled } = input as SlotFactoryMap['model.selection.catalog-picker']['props']
    return <button disabled={disabled} onClick={() => { onSelect({ ...managerModel, reasoningEffort: 'low' }) }}>Choose low model</button>
  } })
  fireEvent.click(screen.getByRole('button', { name: 'Choose low model' }))
  expect(selectMemberModel).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Apply selected model' }))
  await waitFor(() => { expect(selectMemberModel).toHaveBeenCalledExactlyOnceWith(child, {
    provider: 'new-provider', model: 'new', reasoningEffort: 'low', contextBudget: { contextWindow: 32_000 },
  }) })
})

it('does not borrow the manager budget when a member uses the model’s default capacity', async () => {
  const { selectMemberModel } = setup({ members: [{ sessionId: child, name: 'Developer',
    model: { provider: 'openai', model: 'old' }, running: false }] })
  fireEvent.click(screen.getByLabelText('Select Developer'))
  fireEvent.click(screen.getByRole('button', { name: 'Apply general manager model to selected members' }))
  await waitFor(() => { expect(selectMemberModel).toHaveBeenCalledExactlyOnceWith(child, { provider: 'new-provider', model: 'new' }) })
})

it('keeps model changes unavailable until a member’s actual selection is known', () => {
  const { selectMemberModel } = setup({ members: [{ sessionId: child, name: 'Developer', model: undefined, running: false }] })
  expect(screen.getByLabelText<HTMLInputElement>('Select Developer').disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply general manager model to selected members' }).disabled).toBe(true)
  expect(selectMemberModel).not.toHaveBeenCalled()
})

it('disables recovery writes while the same source Session is busy in another panel', () => {
  setup({ recoveryState: { unconfirmed: false, busy: true } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retire task 20' }).disabled).toBe(true)
  expect(screen.getByLabelText<HTMLInputElement>('Select Developer').disabled).toBe(true)
})

it('retains view access without exposing unauthorized mutation actions', () => {
  const { props, rerender } = setup()
  const { retireWorkflowTask: _retire, selectMemberModel: _select, ...readonly } = props
  rerender(<WorkflowRecovery {...readonly} />)
  expect(screen.getByText('Implement report')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Retire task 20' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Apply general manager model to selected members' })).toBeNull()
  expect(screen.getByLabelText<HTMLInputElement>('Select Developer').disabled).toBe(true)
})

it.each(['running', 'unknown', 'reassigned', 'dependency', 'completed-dependency'] as const)('disables retirement when the owner or dependencies are unsafe: %s', (reason) => {
  const { props, rerender } = setup()
  const task = props.board!.tasks[0]!
  const members = reason === 'running' || reason === 'unknown'
    ? [{ ...props.members[0]!, running: reason === 'running' ? true : undefined }] : props.members
  const tasks = reason === 'reassigned' ? [{ ...task, ownerId: other }]
    : reason.includes('dependency') ? [task, { ...task, id: '21' as typeof taskId, status: reason === 'completed-dependency' ? 'completed' as const : 'pending' as const, blockedBy: [taskId] }]
      : [task]
  rerender(<WorkflowRecovery {...props} members={members} board={{ enabled: true, tasks }} />)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retire task 20' }).disabled).toBe(true)
})

it('retains an unconfirmed outcome after the refreshed task disappears and requires an explicit recheck', async () => {
  const retireWorkflowTask = vi.fn<NonNullable<WorkflowRecoveryProps['retireWorkflowTask']>>().mockResolvedValue({ ok: false,
    error: { name: 'TeamError', code: 'TEAM_TASK_PERSISTENCE_UNCONFIRMED', message: 'Disk flush not confirmed.' } })
  const { props, rerender, recheckRecovery } = setup({ retireWorkflowTask })
  fireEvent.click(screen.getByRole('button', { name: 'Retire task 20' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm retirement' }))
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('Disk flush not confirmed.') })
  rerender(<WorkflowRecovery {...props} board={{ enabled: true, tasks: [] }} />)
  expect(screen.getByRole('alert').textContent).toContain('Disk flush not confirmed.')
  expect(screen.queryByText('Earlier assignments are settled. Resume the workflow when you are ready.')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Recheck current state' }))
  await waitFor(() => { expect(recheckRecovery).toHaveBeenCalledOnce() })
  expect(retireWorkflowTask).toHaveBeenCalledOnce()
})

it('changes only explicitly selected members and preserves their budget while discarding incompatible reasoning', async () => {
  const { selectMemberModel } = setup({ members: [
    { sessionId: child, name: 'Developer', model, running: false },
    { sessionId: other, name: 'Reviewer', model: { ...model, contextBudget: { contextWindow: 64_000 } }, running: false },
  ] })
  fireEvent.click(screen.getByLabelText('Select Developer'))
  fireEvent.click(screen.getByRole('button', { name: 'Apply general manager model to selected members' }))
  await waitFor(() => { expect(selectMemberModel).toHaveBeenCalledExactlyOnceWith(child, {
    provider: 'new-provider', model: 'new', contextBudget: { contextWindow: 32_000 },
  }) })
  expect(screen.getByText('Model selection saved')).toBeTruthy()
})

it('reports each result when a selected model batch partly fails', async () => {
  const selectMemberModel = vi.fn<NonNullable<WorkflowRecoveryProps['selectMemberModel']>>()
    .mockResolvedValueOnce({ ok: true, value: undefined })
    .mockResolvedValueOnce({ ok: false, error: { message: 'Model unavailable.', code: 'MODEL_UNAVAILABLE' } })
  setup({ selectMemberModel, members: [
    { sessionId: child, name: 'Developer', model, running: false }, { sessionId: other, name: 'Reviewer', model, running: false },
  ] })
  fireEvent.click(screen.getByLabelText('Select Developer'))
  fireEvent.click(screen.getByLabelText('Select Reviewer'))
  fireEvent.click(screen.getByRole('button', { name: 'Apply general manager model to selected members' }))
  await waitFor(() => { expect(screen.getByText('Model unavailable.')).toBeTruthy() })
  expect(within(screen.getByRole('listitem', { name: 'Developer' })).getByText('Model selection saved')).toBeTruthy()
  expect(within(screen.getByRole('listitem', { name: 'Reviewer' })).queryByText('Model selection saved')).toBeNull()
})
