/** Ordered Chat rows, local echoes, and running status share the flow slot's parent. */
import { Fragment, memo, type ReactElement } from 'react'
import type { RenderEntry } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PendingSubmission } from '@deepseek-ai/dsh-api-session-controller/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { ChatFlowSlotProps } from '../contract/slots.ts'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'
import { hasAssistantReplyContent } from '../contract/assistant-content.ts'
import { ChatNodeSeat } from './ChatNodeSeat.tsx'
import { ChatGroupSeat } from './ChatGroupSeat.tsx'
import { PendingSteeringBubble, PendingSubmissionBubble } from './MessageItem.tsx'
import { chatRenderKey } from './render-entry.ts'
import { RunningStatus } from './RunningStatus.tsx'

/** A local submission echo, or a Host-pending steering item without a local submission. */
type PendingInput = ChatFlowSlotProps['pendingInputs'][number]

/** Whether the echo is a local submission rather than a Host-pending steering item. */
function isLocalSubmission(item: PendingInput): item is PendingSubmission {
  return 'requestId' in item
}

/** Whether the echo is a local submission that opens a new Turn. */
function isTranscriptEcho(item: PendingInput): boolean {
  return isLocalSubmission(item) && item.placement === 'transcript'
}

interface FlowIntervalCutoff {
  readonly key: string
  readonly time: number
}

/**
 * Read the visible message time without treating process rows as content anchors.
 * @param node - one currently rendered root Node.
 * @returns the content message's time, or absence for process and extension kinds.
 */
const contentMessageTime = (node: ChatNode | undefined): number | undefined => {
  switch (node?.kind) {
    case 'user':
    case 'steering':
    case 'turn-trigger': return node.data.time
    case 'assistant-step': return hasAssistantReplyContent(node.data.blocks) ? node.data.time : undefined
    // Other merge-extensible renderer kinds do not define content-message times.
    default: return undefined
  }
}

/**
 * Partition only the current flow's root messages, preserving their existing order.
 * @param entries - visible root Nodes and process-group references.
 * @param nodes - current keyed Node reader.
 * @returns nondecreasing time cutoffs; settlement can pass an interleaved input's time.
 */
const flowIntervalCutoffs = (entries: readonly RenderEntry[], nodes: ChatNodeStore): readonly FlowIntervalCutoff[] => {
  const cutoffs: FlowIntervalCutoff[] = []
  let previous: number | undefined
  for (const entry of entries) {
    if (entry.kind !== 'node' || entry.groupPart === 'reasoning') continue
    const time = contentMessageTime(nodes.get(entry.key) as ChatNode | undefined)
    if (time === undefined) continue
    previous = previous === undefined ? time : Math.max(previous, time)
    cutoffs.push({ key: chatRenderKey(entry), time: previous })
  }
  return cutoffs
}

/**
 * Keep the flow stable when a token update leaves every content-message cutoff unchanged.
 * @param left - previously selected cutoffs.
 * @param right - current cutoffs.
 * @returns whether all render identities and times match.
 */
const sameIntervalCutoffs = (left: readonly FlowIntervalCutoff[], right: readonly FlowIntervalCutoff[]): boolean =>
  left.length === right.length && left.every((cutoff, index) => cutoff.key === right[index]?.key && cutoff.time === right[index].time)

/** Render a Turn's extension once, including when its last visible row is a process group. */
const TurnAfterSeat = ({ entry, next, useChatNode, useChatGroup, useChat, renderSlot }: Pick<ChatFlowSlotProps,
  'useChatNode' | 'useChatGroup' | 'useChat' | 'renderSlot'> & { entry: RenderEntry; next: RenderEntry | undefined }) => {
  const nodeTurn = useChatNode(entry.kind === 'node' ? entry.key : '', (node) => {
    const location = node?.location
    return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : undefined
  })
  const groupTurn = useChatGroup(entry.kind === 'group' ? entry.key : '', group => group?.data.turn)
  const nextNodeTurn = useChatNode(next?.kind === 'node' ? next.key : '', (node) => {
    const location = node?.location
    return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : undefined
  })
  const nextGroupTurn = useChatGroup(next?.kind === 'group' ? next.key : '', group => group?.data.turn)
  const timeline = useChat(snapshot => snapshot.timeline)
  const number = entry.kind === 'node' ? nodeTurn : groupTurn
  if (number === undefined || number === (next?.kind === 'group' ? nextGroupTurn : nextNodeTurn)) return null
  const turn = timeline.turns.get(number)
  if (turn === undefined) return null
  const index = timeline.turnOrder.indexOf(number)
  const nextNumber = timeline.turnOrder[index + 1]
  return renderSlot('conversation.chat.turn.after', {
    turn, nextTurn: nextNumber === undefined ? undefined : timeline.turns.get(nextNumber), first: index === 0,
  })
}

/** Render the flow without adding a DOM parent or changing keyed row positions. */
export const ChatFlow = memo(function ChatFlow({
  entries, pendingInputs, lastInputTurn, deferCollapse,
  useSession, useChat, useChatNode, useChatNodeBottom, useChatNodeProcess, useChatGroup, usePresentation, useConnectionState,
  useStore, actions, renderSlot, renderFactorySlot, t, useGroupAction, useGroupHeaderAction,
  cwd, openFile, inspectCall, inspectRequest, forkAt, loadImage,
}: ChatFlowSlotProps) {
  const nodeStore = useChat(snapshot => snapshot.nodes)
  const intervalCutoffs = useChat(snapshot => flowIntervalCutoffs(entries, snapshot.nodes), sameIntervalCutoffs)
  const running = useSession(snapshot => snapshot.running)
  const disconnected = useConnectionState(state => state === 'disconnected' || state === 'connecting')
  const latestTurnAnchor = useChat(snapshot => snapshot.navigation.items().at(-1)?.anchorKey)
  const runningStartTime = useChatNode(latestTurnAnchor ?? '', (node) => {
    const location = node?.location
    return location?.kind === 'turn' || location?.kind === 'step'
      ? location.turn.status === 'open' ? location.turn.start?.time : undefined
      : undefined
  })
  const latestTurnOpen = useChatNode(latestTurnAnchor ?? '', (node) => {
    const location = node?.location
    return (location?.kind === 'turn' || location?.kind === 'step') && location.turn.status === 'open'
  })
  const holding = !running && latestTurnOpen
  const seatProps = {
    nodeStore, useChatNode, useChatNodeBottom, useChatNodeProcess, usePresentation,
    useStore, actions, renderSlot, t, useGroupAction, deferCollapse,
    cwd, openFile, inspectCall, inspectRequest, forkAt, loadImage,
  }
  let intervalIndex = 0
  const rows = entries.map((entry, index) => {
    let row: ReactElement
    switch (entry.kind) {
      case 'node':
        row = <ChatNodeSeat {...seatProps} nodeKey={entry.key}
          {...entry.groupPart === undefined ? {} : { groupPart: entry.groupPart }} />
        break
      case 'group':
        row = <ChatGroupSeat {...seatProps} groupKey={entry.key}
          useChatGroup={useChatGroup} useGroupHeaderAction={useGroupHeaderAction} />
        break
      default:
        return assertNever(entry)
    }
    const key = chatRenderKey(entry)
    const cutoff = intervalCutoffs[intervalIndex]
    const from = intervalCutoffs[intervalIndex - 1]?.time
    const interval = cutoff?.key === key ? renderSlot('conversation.chat.flow.interval', {
      ...from === undefined ? {} : { from },
      until: cutoff.time, first: intervalIndex === 0,
    }) : null
    if (cutoff?.key === key) intervalIndex++
    return <Fragment key={key}>{interval}{row}<TurnAfterSeat entry={entry} next={entries[index + 1]}
      useChat={useChat} useChatNode={useChatNode} useChatGroup={useChatGroup} renderSlot={renderSlot} /></Fragment>
  })
  // Transcript echoes open the running Turn and precede the status; steering
  // and Inbox echoes follow it, so the status stays on the running Turn's tail.
  // The first transcript echo opens the next Turn, whose first claim takes the
  // steering already pending ahead of it before that prompt; those echoes lead
  // the same Turn in claim order.
  const firstTranscript = pendingInputs.findIndex(isTranscriptEcho)
  const leadingRows: ReactElement[] = []
  const openingRows: ReactElement[] = []
  const pendingRows: ReactElement[] = []
  for (const [index, item] of pendingInputs.entries()) {
    const row = isLocalSubmission(item)
      ? <PendingSubmissionBubble key={item.requestId} submission={item}
        loadImage={loadImage} renderFactorySlot={renderFactorySlot} t={t} />
      : <PendingSteeringBubble key={item.id} content={item.content}
        loadImage={loadImage} renderFactorySlot={renderFactorySlot} t={t} />
    if (index <= firstTranscript) leadingRows.push(row)
    else if (isTranscriptEcho(item)) openingRows.push(row)
    else pendingRows.push(row)
  }
  const tail = entries.at(-1)
  const node = tail?.kind === 'node' ? nodeStore.get(tail.key) : undefined
  // An empty opening control follows the echoes that lead its Turn.
  // All rows share this keyed list so inserting the control keeps the echoes mounted.
  if (node?.kind === 'turn-process' && node.location.kind === 'turn'
    && node.location.turn.status === 'open' && node.location.turn.turn !== lastInputTurn) {
    rows.splice(rows.length - 1, 0, ...leadingRows.splice(0))
  }
  // Rows enter before the keyed status and echoes after it, so React never moves its DOM node. The
  // running bit and the Turn's end arrive separately: after the bit clears, an open latest Turn keeps
  // the status slot (hidden) until its actions row takes the slot in the same commit.
  const lastCutoff = intervalCutoffs.at(-1)
  return [
    ...rows,
    <Fragment key="flow-interval-tail">{renderSlot('conversation.chat.flow.interval', {
      ...lastCutoff === undefined ? {} : { from: lastCutoff.time },
      first: lastCutoff === undefined,
    })}</Fragment>,
    ...leadingRows, ...openingRows,
    ...running || holding ? [<RunningStatus key="running" startTime={runningStartTime} paused={disconnected}
      holding={holding} t={t} />] : [],
    ...pendingRows,
  ]
})
