// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { SlotFactoryMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamActivityEntry, TeamMemberConfig, TeamMemberId } from '@deepseek-ai/dsh-team-workspace/types'
import type { MemberMcp } from '@deepseek-ai/dsh-team-workspace/capabilities'
import type {} from '../src/client/index.ts'
import { Activity, TeamWorkspace, type MemberRow, type TeamWorkspaceProps } from '../src/client/TeamWorkspace.tsx'
import { TeamSettings, type TeamSettingsProps } from '../src/client/TeamSettings.tsx'
import { TeamChatContent, type TeamChatContentProps } from '../src/client/TeamChat.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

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

  it('keeps each root turn’s member dialogue in its own time interval with shared-scroll pagination', () => {
    const loadOlder = vi.fn()
    const retry = vi.fn()
    const props = { rootId, members: [{ config: { ...member, sessionId: childId, started: true } }], conversation: true,
      activity: { phase: 'error' as const, error: 'Disconnected', entries: [
        { sourceSessionId: childId, seq: 3, time: 5_000, kind: 'message' as const, text: 'Later turn dialogue' },
        { sourceSessionId: childId, seq: 2, time: 3_000, kind: 'message' as const, text: 'First turn dialogue' },
      ], hasMore: true, loadingOlder: false }, openSession: () => {}, loadOlder, retry, t: makeTranslate(en, commonEn) }
    const { container, rerender } = render(<Activity {...props} window={{ first: true, from: 1_000, until: 5_000 }} />)
    expect(screen.getByText('First turn dialogue')).toBeTruthy()
    expect(screen.queryByText('Later turn dialogue')).toBeNull()
    expect(container.querySelector('[data-team-activity-scroll]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Load older activity' }))
    expect(loadOlder).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledOnce()
    rerender(<Activity {...props} window={{ first: false, from: 5_000 }} />)
    expect(screen.getByText('Later turn dialogue')).toBeTruthy()
    expect(screen.queryByText('First turn dialogue')).toBeNull()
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
    expect(within(rows()[0]! as HTMLElement).getByText(`Coordinator → ${name}`)).toBeTruthy()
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
  it('stages HTTP authorization outside the roster and retains it after a failed save', async () => {
    const { save } = setupSettings()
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
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe(name)
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save member' }).disabled).toBe(false) })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(2) })
    expect(save.mock.calls[1]?.[2]).toEqual(first[2])
  })

  it('preserves existing authorization when its write-only key is left empty', async () => {
    const server: MemberMcp = { name: 'research-api', enabled: true, transport: 'streamable-http', command: '', args: [], env: '{}', cwd: '',
      url: 'https://example.com/mcp', headers: '{"Authorization":"Bearer ${credential:EXISTING_KEY}"}', timeoutMs: 60000 }
    const { save } = setupSettings(modelGroups, {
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
    const { save } = setupSettings(modelGroups, {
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
    const { props, rerender, save } = setupSettings()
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
    const { save } = setupSettings()
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    expect(screen.getByLabelText<HTMLInputElement>('Identifier').readOnly).toBe(true)
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Checks research evidence' } })
    fireEvent.click(screen.getByRole('switch', { name: 'Agent enabled' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledOnce() })
    expect(save.mock.calls[0]?.[1].members[0]).toMatchObject({ ...member, description: 'Checks research evidence', enabled: false })
  })

  it('requires an available catalog model before adding a member', () => {
    const { save: configure } = setupSettings([])
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Blair' } })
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
    const { save } = setupSettings(reasoningGroups, {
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
    const { save } = setupSettings(reasoningGroups, {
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
    const { save } = setupSettings(groups)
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
    setupSettings()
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
    const { save } = setupSettings(groups, {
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
    const { save } = setupSettings(modelGroups, {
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
    const { save } = setupSettings([])
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }))
    fireEvent.change(screen.getByLabelText('Instructions'), { target: { value: 'Check new sources' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save member' }))
    await waitFor(() => { expect(save).toHaveBeenCalledWith(1, { enabled: false, members: [{ ...member, instructions: 'Check new sources' }] }) })
  })

  it('saves an independent context window without changing another member or the model catalog', async () => {
    const colleague = { ...member, id: 'second-member' as TeamMemberId, name: 'Blair' }
    const { save } = setupSettings(contextGroups, {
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
    const { save } = setupSettings(contextGroups, {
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
    const { save } = setupSettings(contextGroups, {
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
    const { save } = setupSettings(contextGroups, {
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
    setupSettings()
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const window = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Context window' })
    expect(window.disabled).toBe(true)
    expect(Array.from(window.options, option => option.value)).toEqual([''])
    expect(screen.getByText('This model provides no adjustable context window.')).toBeTruthy()
  })

  it('disables the context window without a known output reservation', () => {
    const groups = [{ ...modelGroups[0]!, models: [{ id: model.model, name: 'Model A', context: { contextWindow: 128_000 } }] }]
    setupSettings(groups)
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))
    const window = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Context window' })
    expect(window.disabled).toBe(true)
    expect(Array.from(window.options, option => option.value)).toEqual([''])
    expect(screen.getByText('Configure the model output limit to select a context window.')).toBeTruthy()
  })

  it('retains a saved context window without metadata and allows explicitly clearing it', async () => {
    const configured: TeamMemberConfig = { ...member, model: { ...model, contextBudget: { contextWindow: 128_000 } } }
    const { save } = setupSettings(modelGroups, {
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
    const { save } = setupSettings()
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Blair' } })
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
    expect(screen.getByText(`${name} → Coordinator`).textContent).toBe(`${name} → Coordinator`)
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
