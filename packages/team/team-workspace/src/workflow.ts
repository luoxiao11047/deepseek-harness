/** Supported BPMN semantics, canonical XML generation, and deterministic process routing. */
import { BpmnModdle } from 'bpmn-moddle'
import { z } from 'zod'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { TeamWorkflowGraph, TeamWorkflowInstance, TeamWorkflowNode } from './types.ts'
import * as schema from './schemas.ts'

function invalid(message: string): never {
  throw new HarnessError(message, 'TEAM_WORKSPACE_INVALID_WORKFLOW')
}
const tags = {
  start: 'startEvent', end: 'endEvent', agent: 'task', approval: 'userTask',
  exclusive: 'exclusiveGateway', parallelSplit: 'parallelGateway', parallelJoin: 'parallelGateway',
} as const
const reference = z.object({ id: z.string() })
const element = z.object({
  $type: z.string(), id: z.string(), name: z.string().optional(),
  documentation: z.array(z.object({ text: z.string() })).max(1).optional(),
  sourceRef: reference.optional(), targetRef: reference.optional(),
  incoming: z.array(reference).optional(), outgoing: z.array(reference).optional(), gatewayDirection: z.string().optional(),
})
const definitions = z.object({
  $type: z.literal('bpmn:Definitions'), rootElements: z.array(z.object({
    $type: z.literal('bpmn:Process'), flowElements: z.array(z.unknown()).max(384),
  })).length(1),
})
const allowedProperties = new Set(['$type', 'id', 'name', 'documentation', 'sourceRef', 'targetRef', 'incoming', 'outgoing', 'gatewayDirection'])
const escapeXml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const documentation = (value: object): string => Object.keys(value).length
  ? '<bpmn:documentation>' + escapeXml(JSON.stringify(value)) + '</bpmn:documentation>' : ''

/**
 * Encode the exact graph consumed by the runtime using BPMN task documentation for properties.
 * @param graph - validated activity and routing definitions.
 * @returns BPMN process XML ready for the editor to lay out.
 */
export function workflowXml(graph: TeamWorkflowGraph): string {
  const nodes = graph.nodes.map(({ id, name, kind, ...metadata }) => {
    const tag = 'bpmn:' + tags[kind]
    return '<' + tag + ' id="' + escapeXml(id) + '" name="' + escapeXml(name) + '">' + documentation(metadata) + '</' + tag + '>'
  })
  const edges = graph.edges.map(edge => '<bpmn:sequenceFlow id="' + escapeXml(edge.id) + '" sourceRef="' +
    escapeXml(edge.from) + '" targetRef="' + escapeXml(edge.to) + '">' +
    (edge.condition ? documentation(edge.condition) : '') + '</bpmn:sequenceFlow>')
  return '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" targetNamespace="urn:dsh:team"><bpmn:process id="CompanyProcess">' +
    nodes.join('') + edges.join('') + '</bpmn:process></bpmn:definitions>'
}

/**
 * Read the BPMN process and reject unsupported activities and execution properties.
 * @param xml - user-provided or generated standard BPMN document.
 * @returns Validated process in execution order.
 */
export async function parseWorkflow(xml: string): Promise<TeamWorkflowGraph> {
  if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) invalid('Document type declarations are unsupported')
  const { rootElement, warnings } = await new BpmnModdle().fromXML(xml)
  if (warnings.length) invalid(warnings.map(warning => warning.message).join(', '))
  const containers = z.object({ rootElements: z.array(z.unknown()) }).parse(rootElement)
  const rawProcess = containers.rootElements[0]
  const processKeys = new Set(['$type', 'id', 'name', 'isExecutable', 'flowElements', 'documentation'])
  if (!rawProcess || typeof rawProcess !== 'object' || Object.keys(rawProcess).some(key => !processKeys.has(key))) invalid('Unsupported BPMN process property')
  if (rootElement && typeof rootElement === 'object' && ['imports', 'relationships', 'extensions', 'extensionElements'].some(key => Object.hasOwn(rootElement, key)))
    invalid('Process imports and extensions are unsupported')
  const [process] = definitions.parse(rootElement).rootElements
  if (!process) invalid('One BPMN process is required')
  const graph: TeamWorkflowGraph = { nodes: [], edges: [] }
  const connections = new Map<string, { incoming?: string[]; outgoing?: string[]; direction?: string }>()
  for (const raw of process.flowElements) {
    const row = element.parse(raw)
    if (typeof raw !== 'object' || !raw) invalid('Invalid BPMN element')
    for (const key of Object.getOwnPropertyNames(raw)) if (key !== '$attrs' && key !== '$parent' && !allowedProperties.has(key)) invalid('Unsupported BPMN property ' + key)
    if ('$attrs' in raw && raw.$attrs && Object.keys(raw.$attrs).length) invalid('Unsupported BPMN attributes')
    const doc = row.documentation?.[0]
    const metadata: unknown = doc ? JSON.parse(doc.text) : undefined
    if (row.$type === 'bpmn:SequenceFlow') {
      if (!row.sourceRef || !row.targetRef) invalid('Sequence flow requires two endpoints')
      graph.edges.push({
        id: row.id, from: row.sourceRef.id, to: row.targetRef.id,
        ...(metadata !== undefined && { condition: schema.predicate.parse(metadata) }),
      })
    } else {
      const kind = (Object.keys(tags) as TeamWorkflowNode['kind'][]).find(candidate =>
        tags[candidate].toLowerCase() === row.$type.slice(5).toLowerCase())
      if (!kind) invalid('Unsupported BPMN element ' + row.$type)
      connections.set(row.id, {
        ...(row.incoming && { incoming: row.incoming.map(edge => edge.id) }),
        ...(row.outgoing && { outgoing: row.outgoing.map(edge => edge.id) }),
        ...(row.gatewayDirection && { direction: row.gatewayDirection }),
      })
      graph.nodes.push({ id: row.id, name: row.name ?? row.id, kind, ...schema.nodeMetadata.parse(metadata ?? {}) })
    }
  }
  for (const node of graph.nodes) {
    const incoming = graph.edges.filter(edge => edge.to === node.id)
    const outgoing = graph.edges.filter(edge => edge.from === node.id)
    const declared = connections.get(node.id)
    for (const [references, edges] of [[declared?.incoming, incoming], [declared?.outgoing, outgoing]] as const)
      if (references && (references.length !== edges.length || edges.some(edge => !references.includes(edge.id))))
        invalid('Activity references disagree with sequence flow endpoints at ' + node.id)
    if (declared?.direction && declared.direction !== 'Unspecified' &&
      declared.direction !== (incoming.length > 1 ? 'Converging' : 'Diverging'))
      invalid('Gateway direction disagrees with sequence flows at ' + node.id)
    if (node.kind === 'parallelSplit' && incoming.length > 1) node.kind = 'parallelJoin'
  }
  return orderGraph(schema.graph.parse(graph))
}

/** Validate structured branches. Each branch must meet its matching gateway before an outer branch can close. */
function orderGraph(graph: TeamWorkflowGraph): TeamWorkflowGraph {
  const { nodes, edges } = graph
  const ids = nodes.map(node => node.id)
  if (new Set([...ids, ...edges.map(edge => edge.id)]).size !== nodes.length + edges.length ||
    edges.some(edge => !ids.includes(edge.from) || !ids.includes(edge.to))) invalid('Invalid or duplicate BPMN identity')
  if (nodes.filter(node => node.kind === 'start').length !== 1 || nodes.filter(node => node.kind === 'end').length !== 1)
    invalid('A process needs one start and one end event')
  const ordered: TeamWorkflowNode[] = []
  type Branch = { split: string; edge: string }
  const paths = new Map<string, Branch[]>()
  for (let count = 0;count < nodes.length;count++) {
    const node = nodes.find(row => !paths.has(row.id) &&
      edges.filter(edge => edge.to === row.id).every(edge => paths.has(edge.from)))
    if (!node) invalid('A process cannot contain cycles')
    const incoming = edges.filter(edge => edge.to === node.id)
    const outgoing = edges.filter(edge => edge.from === node.id)
    const split = node.kind === 'parallelSplit' || (node.kind === 'exclusive' && outgoing.length > 1)
    const join = node.kind === 'parallelJoin' || (node.kind === 'exclusive' && incoming.length > 1)
    if ((node.kind === 'exclusive' && split === join) ||
      (join ? incoming.length < 2 : incoming.length !== (node.kind === 'start' ? 0 : 1)) ||
      (split ? outgoing.length < 2 : outgoing.length !== (node.kind === 'end' ? 0 : 1)))
      invalid('Invalid gateway or activity connections at ' + node.id)
    if (node.kind === 'exclusive' && split) {
      if (outgoing.filter(edge => !edge.condition).length !== 1) invalid('Exclusive split requires one fallback flow')
    } else if (outgoing.some(edge => edge.condition)) invalid('Conditions require an exclusive split')
    const stacks = incoming.map((edge) => {
      const path = paths.get(edge.from) ?? []
      return edges.filter(other => other.from === edge.from).length > 1 ? [...path, { split: edge.from, edge: edge.id }] : path
    })
    let path = stacks[0] ?? []
    if (join) {
      const fork = path.at(-1)?.split
      const branches = stacks.map(stack => stack.at(-1))
      if (!fork || branches.some(branch => branch?.split !== fork) ||
        new Set(branches.map(branch => branch?.edge)).size !== edges.filter(edge => edge.from === fork).length ||
        (nodes.find(row => row.id === fork)?.kind === 'exclusive') !== (node.kind === 'exclusive'))
        invalid('Mismatched branch join at ' + node.id)
      path = path.slice(0, -1)
    }
    if (node.kind === 'end' && path.length) invalid('Unclosed branch before end')
    paths.set(node.id, path)
    ordered.push(node)
  }
  return { nodes: ordered, edges }
}

/**
 * Advance structural events and gateways, stopping at ready agent and human activities.
 * @param instance - mutable copy of the accepted attempt.
 */
export function routeWorkflow(instance: TeamWorkflowInstance): void {
  const states = new Map(instance.nodes.map(state => [state.nodeId, state]))
  const edges = instance.graph.edges
  for (const node of instance.graph.nodes) {
    const state = states.get(node.id)
    if (!state || state.status !== 'waiting') continue
    const incoming = edges.filter(edge => edge.to === node.id)
    if (incoming.some(edge => !['completed', 'skipped'].includes(states.get(edge.from)?.status ?? ''))) continue
    const selected = incoming.some((edge) => {
      if (states.get(edge.from)?.status === 'skipped') return false
      const routed = states.get(edge.from)?.selectedEdgeId
      return !routed || edge.id === routed
    })
    if (incoming.length && !selected) state.status = 'skipped'
    else if (node.kind === 'agent' || node.kind === 'approval') state.status = 'ready'
    else {
      if (node.kind === 'exclusive' && edges.some(edge => edge.from === node.id && edge.condition &&
        !Object.hasOwn(instance.data, edge.condition.field))) continue
      const routes = edges.filter(edge => edge.from === node.id)
      if (node.kind === 'exclusive' && routes.length > 1) {
        const matches = routes.filter(edge => edge.condition && instance.data[edge.condition.field] === edge.condition.equals)
        if (matches.length > 1) invalid('Several conditions match at ' + node.id)
        const selectedEdge = matches[0] ?? routes.find(edge => !edge.condition)
        if (!selectedEdge) invalid('Exclusive split requires a selected flow')
        state.selectedEdgeId = selectedEdge.id
      }
      state.status = 'completed'
      if (node.kind === 'end') instance.status = 'completed'
    }
  }
}
