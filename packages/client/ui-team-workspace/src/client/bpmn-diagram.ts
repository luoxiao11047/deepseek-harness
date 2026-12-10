/** BPMN document construction and the typed properties used by the company editor. */
import type { Element } from 'bpmn-js/lib/model/Types.js'

/** BPMN model namespace, independent of an imported document's prefix choice. */
export const BPMN_MODEL = 'http://www.omg.org/spec/BPMN/20100524/MODEL'

/** Browser read limit matching the template's maximum length at four UTF-8 bytes per character. */
export const MAX_BPMN_IMPORT_BYTES = 524_288 * 4

/**
 * Download model XML as a standalone BPMN document.
 * @param name - display name used for the download.
 * @param xml - the serialized process and its diagram coordinates.
 */
export const downloadBpmn = (name: string, xml: string): void => {
  const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${name}.bpmn`
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => { URL.revokeObjectURL(url) }, 0)
}

/** Semantic fields read by the workflow properties editor. */
interface BpmnBusinessProperties {
  name?: string
  documentation?: { text?: string }[]
  sourceRef?: { $type?: string }
}

/**
 * Read supported properties from bpmn-js's untyped semantic element.
 * @param element - BPMN canvas element.
 * @returns the properties consumed by the editor.
 */
export const businessProperties = (element: Element): BpmnBusinessProperties => element.businessObject as BpmnBusinessProperties

/**
 * Build a BPMN process for a blank template or a sequence of reviewable stages.
 * @param labels - stage names in review order.
 * @returns BPMN XML ready for auto-layout.
 */
export const createWorkflowXml = (labels: readonly string[] = []): string => {
  const doc = document.implementation.createDocument(BPMN_MODEL, 'definitions')
  const root = doc.documentElement
  root.setAttribute('targetNamespace', 'urn:dsh:team')
  const process = doc.createElementNS(BPMN_MODEL, 'process')
  process.setAttribute('id', 'CompanyProcess')
  root.append(process)
  const append = (type: string, id: string, attributes: Record<string, string> = {}) => {
    const element = doc.createElementNS(BPMN_MODEL, type)
    element.setAttribute('id', id)
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
    process.append(element)
    return element
  }
  append('startEvent', 'Begin')
  let previous = 'Begin'
  for (const [index, label] of labels.entries()) {
    const step = `Step_${index + 1}`
    const task = append('task', step, { name: label })
    const documentation = doc.createElementNS(BPMN_MODEL, 'documentation')
    documentation.textContent = JSON.stringify({ reviewRequired: true })
    task.append(documentation)
    append('sequenceFlow', `Enter_${step}`, { sourceRef: previous, targetRef: step })
    previous = step
  }
  append('endEvent', 'Finish')
  append('sequenceFlow', 'FinishFlow', { sourceRef: previous, targetRef: 'Finish' })
  return new XMLSerializer().serializeToString(doc)
}
