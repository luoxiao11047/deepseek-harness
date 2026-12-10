// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { TeamMemberId, TeamWorkspaceView, TeamWorkflowInstanceId } from '@deepseek-ai/dsh-team-workspace/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { WorkflowSidebarContent, type WorkflowSidebarContentProps } from '../src/client/WorkflowSidebar.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const team: TeamWorkspaceView = {
  enabled: true, revision: 12, members: [],
  workflow: {
    id: 'workflow' as TeamWorkflowInstanceId, status: 'running', attempt: 2, data: {},
    template: { id: 'test', name: 'Month-end review', version: 1, xml: '<bpmn:definitions />' },
    graph: { nodes: [{ id: 'Prepare', name: 'Prepare report', kind: 'agent', reviewRequired: true }], edges: [] },
    nodes: [{ nodeId: 'Prepare', status: 'ready', evidence: 'Reconciled 22 invoices.' }],
  },
}
const props = { team, decide: vi.fn().mockResolvedValue(null), t: makeTranslate(en, commonEn) }

const recoverySetup = () => {
  const start = vi.fn().mockResolvedValue(null)
  const owner = 'worker-session' as SessionId
  type Task = NonNullable<NonNullable<WorkflowSidebarContentProps['recovery']>['board']>['tasks'][number]
  const tasks: Task[] = ['20', '21', '22'].map(id => ({ id: id as Task['id'], revision: 4, subject: `Implementation ${id}`,
    description: 'Retained work', status: 'in_progress', ownerId: owner, blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] }))
  const current: WorkflowSidebarContentProps = { ...props, team: { ...team,
    workflow: { ...team.workflow!, status: 'returned' }, workflowAssignments: tasks.map(task => ({ taskId: task.id,
      memberId: 'worker' as TeamMemberId, sessionId: owner, attempt: 1 })) }, commands: { start }, renderFactorySlot: () => null,
  recovery: { board: { enabled: true, tasks }, members: [], managerModel: { provider: 'old', model: 'old' },
    catalog: { status: 'idle', value: null, error: null } } }
  return { ...render(<WorkflowSidebarContent {...current} />), current, start, tasks }
}

it('lists unfinished workflow assignments before opening recovery and prevents resuming them', () => {
  const { start } = recoverySetup()
  expect(screen.queryByRole('dialog')).toBeNull()
  for (const id of ['20', '21', '22']) expect(screen.getByText(`Task ${id} · Implementation ${id}`)).toBeTruthy()
  const resume = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm and resume' })
  expect(resume.disabled).toBe(true)
  fireEvent.click(resume)
  expect(start).not.toHaveBeenCalled()
})

it.each(['completed', 'deleted'] as const)('keeps old assignments blocked across model changes and permits an explicit resume after %s', async (settled) => {
  const { current, rerender, start, tasks } = recoverySetup()
  const recovery = { ...current.recovery!, managerModel: { provider: 'new', model: 'new' } }
  rerender(<WorkflowSidebarContent {...current} recovery={recovery} />)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm and resume' }).disabled).toBe(true)
  expect(screen.getByText('Task 20 · Implementation 20')).toBeTruthy()
  const unrelated = { ...tasks[0]!, id: '99' as (typeof tasks)[number]['id'], subject: 'Unrelated assignment' }
  recovery.board = { enabled: true, tasks: [unrelated, ...settled === 'deleted' ? [] : tasks.map(task => ({ ...task, status: 'completed' as const }))] }
  rerender(<WorkflowSidebarContent {...current} recovery={recovery} />)
  const resume = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm and resume' })
  expect(resume.disabled).toBe(false)
  expect(screen.queryByText('Task 99 · Unrelated assignment')).toBeNull()
  expect(start).not.toHaveBeenCalled()
  fireEvent.click(resume)
  await waitFor(() => { expect(start).toHaveBeenCalledOnce() })
})

it('blocks active assignments from the displayed attempt without offering retirement for them', () => {
  const { current, rerender, start } = recoverySetup()
  const retireWorkflowTask = vi.fn()
  rerender(<WorkflowSidebarContent {...current} team={{ ...current.team,
    workflowAssignments: current.team.workflowAssignments!.map(assignment => ({ ...assignment, attempt: 2 })) }}
  recovery={{ ...current.recovery!, retireWorkflowTask }} />)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm and resume' }).disabled).toBe(true)
  expect(screen.getByText('Task 20 · Implementation 20')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Review workflow recovery' }))
  expect(screen.queryByRole('button', { name: 'Retire task 20' })).toBeNull()
  expect(screen.queryByText('Earlier assignments are settled. Resume the workflow when you are ready.')).toBeNull()
  expect(start).not.toHaveBeenCalled()
  expect(retireWorkflowTask).not.toHaveBeenCalled()
})

it('shows workflow steps without moving human approval actions out of the conversation', () => {
  render(<WorkflowSidebarContent {...props} />)
  expect(screen.getByText('Month-end review')).toBeTruthy()
  expect(screen.getByText('Prepare report')).toBeTruthy()
  expect(screen.getByText('Reconciled 22 invoices.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Confirm completion' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Approve activity' })).toBeNull()
  expect(props.decide).not.toHaveBeenCalled()
})

it('keeps settled review records available and leaves pending confirmation in the conversation', () => {
  const review = { revision: 3, status: 'approved' as const, content: 'Accepted requirements.' }
  const { rerender } = render(<WorkflowSidebarContent {...props} team={{ ...team, review }} />)
  expect(screen.getByText('Accepted requirements.')).toBeTruthy()
  rerender(<WorkflowSidebarContent {...props} team={{ ...team, review: { ...review, status: 'pending', content: 'Pending requirements.' } }} />)
  expect(screen.queryByText('Pending requirements.')).toBeNull()
})

it('leaves the initial proposed workflow in the conversation', () => {
  render(<WorkflowSidebarContent {...props} team={{ ...team, workflow: { ...team.workflow!, status: 'proposed' } }} />)
  expect(screen.queryByText('Month-end review')).toBeNull()
  expect(screen.queryByText('Prepare report')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Start workflow' })).toBeNull()
})

it('resumes the exact returned attempt once while its request is pending', async () => {
  let finish: (value: string | null) => void = () => {}
  const start = vi.fn().mockImplementation(() => new Promise<string | null>((resolve) => { finish = resolve }))
  render(<WorkflowSidebarContent {...props} team={{ ...team, workflow: { ...team.workflow!, status: 'returned' } }} commands={{ start }} />)
  const resume = screen.getByRole('button', { name: 'Confirm and resume' })
  fireEvent.click(resume)
  fireEvent.click(resume)
  expect(start).toHaveBeenCalledOnce()
  expect(start).toHaveBeenCalledWith({ expectedRevision: 12, instanceId: team.workflow!.id })
  finish('The workflow changed.')
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('The workflow changed.') })
})

it.each([
  { enabled: false },
  { failure: 'Team configuration is unavailable.' },
  { review: { revision: 3, status: 'pending' as const, content: 'Confirm requirements first.' } },
])('does not resume a returned workflow while its team approval is unavailable: %j', (unavailable) => {
  const start = vi.fn()
  render(<WorkflowSidebarContent {...props} team={{ ...team, ...unavailable, workflow: { ...team.workflow!, status: 'returned' } }} commands={{ start }} />)
  const resume = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm and resume' })
  expect(resume.disabled).toBe(true)
  fireEvent.click(resume)
  expect(start).not.toHaveBeenCalled()
})
