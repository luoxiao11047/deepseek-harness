/** Visual BPMN editor restricted to the company workflow activity types. */
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type MouseEvent } from 'react'
import Modeler from 'bpmn-js/lib/Modeler.js'
import Viewer from 'bpmn-js/lib/NavigatedViewer.js'
import type { Element, Root, Shape } from 'bpmn-js/lib/model/Types.js'
import type BpmnFactory from 'bpmn-js/lib/features/modeling/BpmnFactory.js'
import type ElementFactory from 'bpmn-js/lib/features/modeling/ElementFactory.js'
import type Modeling from 'bpmn-js/lib/features/modeling/Modeling.js'
import { layoutProcess } from 'bpmn-auto-layout'
import 'bpmn-js/dist/assets/diagram-js.css'
import 'bpmn-js/dist/assets/bpmn-js.css'
import type { TeamDepartmentConfig, TeamWorkflowTemplate } from '@deepseek-ai/dsh-team-workspace/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button, Input, Modal, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { BpmnProperties } from './BpmnProperties.tsx'
import { BPMN_MODEL, businessProperties, createWorkflowXml, downloadBpmn, MAX_BPMN_IMPORT_BYTES } from './bpmn-diagram.ts'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

const supportedElements = {
  'bpmn:StartEvent': 'workflow.node.start',
  'bpmn:EndEvent': 'workflow.node.end',
  'bpmn:Task': 'workflow.node.agent',
  'bpmn:UserTask': 'workflow.node.approval',
  'bpmn:ExclusiveGateway': 'workflow.node.exclusive',
  'bpmn:ParallelGateway': 'workflow.node.parallel',
} as const

type ElementType = keyof typeof supportedElements
type Canvas = {
  zoom: (value?: number | 'fit-viewport', center?: boolean) => number
  getRootElement: () => Root
  resized: () => void
}
type DiagramServices = {
  canvas: Canvas
  selection: { select: (element: Element | null) => void }
  elementRegistry: { getAll: () => Element[]; get: (id: string) => Element | undefined }
  modeling: Omit<Modeling, 'connect'> & { connect: (from: Element, to: Element) => Element | undefined }
  elementFactory: ElementFactory
  bpmnFactory: BpmnFactory
  create: { start: (event: globalThis.DragEvent, shape: Shape) => void }
  connect: { start: (event: globalThis.MouseEvent, source: Element) => void }
  commandStack: { undo: () => void; redo: () => void; canUndo: () => boolean; canRedo: () => boolean }
}
type Editor = Modeler<DiagramServices>
type WorkflowDiagram = Editor | Viewer<DiagramServices>

const BPMN_DIAGRAM = 'http://www.omg.org/spec/BPMN/20100524/DI'
const ZOOM_STEP = 1.25

/** Fit all activities with room for their selection outlines. */
const fitDiagram = (canvas: Canvas) => { canvas.zoom(canvas.zoom('fit-viewport', true) / 1.05) }

/**
 * Accept a single BPMN process and provide its diagram when a manager produced a semantic graph alone.
 * @param input - imported or generated BPMN process.
 * @returns XML ready for the visual editor.
 */
const diagramXml = async (input: string): Promise<string> => {
  if (/<!DOCTYPE|<!ENTITY/iu.test(input)) throw new Error('Unsupported document declaration')
  const document = new DOMParser().parseFromString(input, 'application/xml')
  if (document.documentElement.namespaceURI !== BPMN_MODEL || document.documentElement.localName !== 'definitions'
    || document.getElementsByTagNameNS(BPMN_MODEL, 'process').length !== 1) throw new Error('Invalid BPMN document')
  if (document.getElementsByTagNameNS(BPMN_DIAGRAM, 'BPMNDiagram').length > 0) return input
  const elements = new Map(Array.from(document.getElementsByTagNameNS(BPMN_MODEL, '*'))
    .flatMap((element) => {
      const id = element.getAttribute('id')
      return id === null ? [] : [[id, element] as const]
    }))
  // The layout library follows inverse references on nodes, which BPMN permits semantic XML to omit.
  for (const edge of document.getElementsByTagNameNS(BPMN_MODEL, 'sequenceFlow')) {
    const id = edge.getAttribute('id')
    if (id === null) continue
    for (const [attribute, childName] of [['sourceRef', 'outgoing'], ['targetRef', 'incoming']] as const) {
      const target = elements.get(edge.getAttribute(attribute) ?? '')
      if (target === undefined || Array.from(target.children).some(child =>
        child.namespaceURI === BPMN_MODEL && child.localName === childName && child.textContent === id)) continue
      const child = document.createElementNS(BPMN_MODEL, childName)
      child.textContent = id
      target.append(child)
    }
  }
  return layoutProcess(new XMLSerializer().serializeToString(document))
}

const layoutTypes = Object.keys(supportedElements) as ElementType[]
const paletteTypes = layoutTypes.filter(type => type !== 'bpmn:UserTask')

const PaletteEntry = ({ type, add, drag, t }: PropsLocale<typeof NS> & {
  type: ElementType
  add: (type: ElementType) => void
  drag: (type: ElementType, event: DragEvent<HTMLButtonElement>) => void
}) => {
  const insert = useCallback(() => { add(type) }, [add, type])
  const place = useCallback((event: DragEvent<HTMLButtonElement>) => { drag(type, event) }, [drag, type])
  return <Button variant="outline" size="sm" draggable onDragStart={place} onClick={insert}>{t(supportedElements[type])}</Button>
}

const displayName = (element: Element): string => {
  const { name } = businessProperties(element)
  return name || element.id
}

/**
 * Edit or inspect one workflow version using the same BPMN documents the Host consumes.
 * @param props - exact workflow version, department options and optional replacement command.
 * @returns a focused workflow dialog.
 */
export const BpmnEditor = ({ template, departments, save, stale = false, close, t }: PropsLocale<typeof NS> & {
  template: TeamWorkflowTemplate
  departments: readonly TeamDepartmentConfig[]
  save?: (value: TeamWorkflowTemplate) => Promise<string | null>
  stale?: boolean
  close: () => void
}) => {
  const container = useRef<HTMLDivElement>(null)
  const importInput = useRef<HTMLInputElement>(null)
  const active = useRef(false)
  const [diagram, setDiagram] = useState<WorkflowDiagram | null>(null)
  const [elements, setElements] = useState<readonly Element[]>([])
  const [selected, setSelected] = useState('')
  const [input, setInput] = useState({ xml: template.xml })
  const [preview, setPreview] = useState(false)
  const [target, setTarget] = useState('')
  const [name, setName] = useState(template.name)
  const [saving, setSaving] = useState(false)
  const [importFailed, setImportFailed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const readonly = save === undefined
  const editor = diagram instanceof Modeler ? diagram : null
  const current = elements.find(element => element.id === selected)

  useEffect(() => {
    const host = container.current
    if (host === null) return
    const instance: WorkflowDiagram = readonly ? new Viewer<DiagramServices>({ container: host })
      : new Modeler<DiagramServices>({ container: host })
    const disposed = new AbortController()
    let initializing = true
    const fitting = new ResizeObserver(() => { if (!initializing && !disposed.signal.aborted) instance.get('canvas').resized() })
    fitting.observe(host)
    const showElements = () => {
      if (disposed.signal.aborted) return
      const rows = instance.get('elementRegistry').getAll().filter(element =>
        element.type === 'bpmn:SequenceFlow' || layoutTypes.some(type => type === element.type))
      setElements(rows)
    }
    instance.on('selection.changed', (event: { newSelection: Element[] }) => {
      if (!disposed.signal.aborted) { setSelected(event.newSelection[0]?.id ?? ''); setTarget('') }
    })
    instance.on('commandStack.changed', showElements)
    void (async () => {
      try {
        const xml = await diagramXml(input.xml || createWorkflowXml())
        disposed.signal.throwIfAborted()
        await instance.importXML(xml)
        disposed.signal.throwIfAborted()
        fitDiagram(instance.get('canvas'))
        showElements()
        setDiagram(instance)
      } catch (_error) {
        if (!disposed.signal.aborted) setImportFailed(true)
      } finally {
        initializing = false
        if (disposed.signal.aborted) instance.destroy()
      }
    })()
    return () => {
      disposed.abort()
      fitting.disconnect()
      if (initializing) instance.detach()
      else instance.destroy()
    }
  }, [readonly, input])

  /**
   * Insert one supported activity adjacent to the selected node.
   * @param kind - BPMN activity type chosen from the palette.
   */
  const addElement = useCallback((kind: ElementType) => {
    if (editor === null) return
    const factory = editor.get('elementFactory')
    const root = editor.get('canvas').getRootElement()
    const shape = factory.createShape({ type: kind })
    const previous = (current !== undefined && current.type !== 'bpmn:SequenceFlow' ? current :
      elements.findLast(element => element.type !== 'bpmn:SequenceFlow')) as Shape | undefined
    const position = previous === undefined ? { x: 128, y: 128 } : { x: previous.x + previous.width + 100, y: previous.y + 95 }
    const modeling = editor.get('modeling')
    modeling.createShape(shape, position, root)
    modeling.updateLabel(shape, t(supportedElements[kind]))
    editor.get('selection').select(shape)
    fitDiagram(editor.get('canvas'))
  }, [editor, current, elements, t])

  /** Connect directly in the diagram or use a selected target for keyboard operation. */
  const connect = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const destination = elements.find(element => element.id === target)
    if (editor === null || current === undefined) return
    if (destination === undefined) {
      editor.get('connect').start(event.nativeEvent, current)
      return
    }
    const edge = editor.get('modeling').connect(current, destination)
    if (edge !== undefined) editor.get('selection').select(edge)
  }, [editor, current, elements, target])

  /**
   * Place the chosen activity at a pointer position using the diagram's native drag gesture.
   * @param kind - BPMN activity type chosen from the palette.
   * @param event - drag originating from the add control.
   */
  const dragElement = useCallback((kind: ElementType, event: DragEvent<HTMLButtonElement>) => {
    if (editor === null) return
    const shape = editor.get('elementFactory').createShape({ type: kind })
    editor.get('create').start(event.nativeEvent, shape)
  }, [editor])

  /** Export the current diagram and accept it against the caller's captured revision. */
  const submit = useCallback(async () => {
    if (editor === null || save === undefined || name.trim() === '' || stale || active.current) return
    active.current = true
    setSaving(true)
    setError(null)
    try {
      const { xml } = await editor.saveXML({ format: true })
      if (xml === undefined) { setError(t('workflow.saveFailed')); return }
      const failure = await save({ ...template, name: name.trim(), xml })
      if (failure === null) close()
      else setError(failure)
    } catch (_error) {
      setError(t('workflow.saveFailed'))
    } finally {
      active.current = false
      setSaving(false)
    }
  }, [editor, save, name, stale, template, close, t])

  const closeWhenIdle = useCallback(() => { if (!active.current) close() }, [close])
  const saveDiagram = useCallback(() => { void submit() }, [submit])
  const rename = useCallback((event: ChangeEvent<HTMLInputElement>) => { setName(event.currentTarget.value) }, [])
  const fit = useCallback(() => { if (diagram !== null) fitDiagram(diagram.get('canvas')) }, [diagram])
  const zoomIn = useCallback(() => {
    const canvas = diagram?.get('canvas')
    if (canvas !== undefined) canvas.zoom(Math.min(3, canvas.zoom() * ZOOM_STEP))
  }, [diagram])
  const zoomOut = useCallback(() => {
    const canvas = diagram?.get('canvas')
    if (canvas !== undefined) canvas.zoom(Math.max(0.1, canvas.zoom() / ZOOM_STEP))
  }, [diagram])
  const remove = useCallback(() => { if (current !== undefined) editor?.get('modeling').removeElements([current]) }, [editor, current])
  const undo = useCallback(() => { editor?.get('commandStack').undo() }, [editor])
  const redo = useCallback(() => { editor?.get('commandStack').redo() }, [editor])
  const togglePreview = useCallback(() => { setPreview(value => !value) }, [])
  const openFile = useCallback(() => { importInput.current?.click() }, [])
  const exportDiagram = useCallback(async () => {
    if (diagram === null) return
    try {
      const { xml } = await diagram.saveXML({ format: true })
      if (xml !== undefined) downloadBpmn(name.trim() || template.name, xml)
    } catch (_error) {
      setError(t('workflow.saveFailed'))
    }
  }, [diagram, name, template.name, t])
  const exportFile = useCallback(() => { void exportDiagram() }, [exportDiagram])

  /**
   * Replace the current draft canvas with an imported BPMN document.
   * @param event - local file chosen from the editor toolbar.
   */
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined || active.current || readonly || stale) return
    active.current = true
    setSaving(true)
    setError(null)
    try {
      if (file.size > MAX_BPMN_IMPORT_BYTES) { setError(t('workflow.importFailed')); return }
      const xml = await diagramXml(await file.text())
      setImportFailed(false)
      setDiagram(null)
      setSelected('')
      setTarget('')
      setElements([])
      setInput({ xml })
    } catch (_error) {
      setError(t('workflow.importFailed'))
    } finally {
      active.current = false
      setSaving(false)
    }
  }

  const locked = saving || stale
  const editing = !readonly && !preview
  return <Modal open title={t(readonly ? 'workflow.diagram' : 'workflow.edit')} closeLabel={t('close')}
    onClose={closeWhenIdle} className={css.bpmnModal ?? ''} contentClassName={css.memberEditorContent ?? ''}>
    <div className={css.settings}>
      {(stale || error !== null || importFailed) && <p role="alert" className={css.error}>
        {stale ? t('settings.conflict') : importFailed ? t('workflow.importFailed') : error}
      </p>}
      {!readonly && <label className={css.field}>{t('workflow.name')}
        <Input value={name} maxLength={200} disabled={locked} onChange={rename} />
      </label>}
      <div className={css.bpmnToolbar} role="group" aria-label={t('workflow.editorToolbar')}>
        {!readonly && <div className={css.actions}>
          <input type="file" accept=".bpmn,.xml" ref={importInput} hidden onChange={(event) => { void importFile(event) }} />
          <Button variant="outline" size="sm" disabled={locked || preview} onClick={openFile}>{t('workflow.import')}</Button>
          <Button variant="outline" size="sm" disabled={locked || editor?.get('commandStack').canUndo() !== true || preview}
            onClick={undo}>{t('workflow.undo')}</Button>
          <Button variant="outline" size="sm" disabled={locked || editor?.get('commandStack').canRedo() !== true || preview}
            onClick={redo}>{t('workflow.redo')}</Button>
        </div>}
        <div className={css.actions}>
          <Button variant="outline" size="sm" disabled={diagram === null} onClick={exportFile}>{t('workflow.export')}</Button>
          {!readonly && <Button variant="outline" size="sm" disabled={diagram === null || locked} onClick={togglePreview}>
            {t(preview ? 'workflow.backToEdit' : 'workflow.preview')}
          </Button>}
        </div>
        <div className={css.actions}>
          <Button variant="outline" size="sm" disabled={diagram === null} onClick={zoomOut}>{t('workflow.zoomOut')}</Button>
          <Button variant="outline" size="sm" disabled={diagram === null} onClick={fit}>{t('workflow.fit')}</Button>
          <Button variant="outline" size="sm" disabled={diagram === null} onClick={zoomIn}>{t('workflow.zoomIn')}</Button>
        </div>
        {!readonly && <Button variant="primary" size="sm" className={css.bpmnSave ?? ''} disabled={locked || diagram === null || name.trim() === ''}
          onClick={saveDiagram}>{t('workflow.save')}</Button>}
      </div>
      <div className={css.bpmnLayout} data-editing={editing || undefined}>
        {editing && <fieldset className={`${css.form} ${css.bpmnPalette}`} disabled={locked || editor === null}>
          <legend>{t('workflow.palette')}</legend>
          {paletteTypes.map(type => <PaletteEntry key={type} type={type} add={addElement} drag={dragElement} t={t} />)}
        </fieldset>}
        <div className={css.bpmnFrame}>
          <div className={css.bpmnCanvas} ref={container} aria-label={t('workflow.diagram')} inert={locked || preview} />
          {diagram === null && !importFailed && <div className={css.bpmnLoading} role="status" aria-label={t('team.loading')}>
            <StateDot state="ongoing" />
          </div>}
        </div>
        {editing && <fieldset className={`${css.form} ${css.bpmnInspector}`} disabled={locked || editor === null}>
          <legend>{t('workflow.properties')}</legend>
          <label className={css.field}>{t('workflow.selectElement')}
            <select value={selected} onChange={(event) => {
              editor?.get('selection').select(editor.get('elementRegistry').get(event.currentTarget.value) ?? null)
            }}>
              <option value="">{t('workflow.selectPlaceholder')}</option>
              {elements.map(element => <option key={element.id} value={element.id}>{displayName(element)}</option>)}
            </select>
          </label>
          {editor !== null && current !== undefined && <>
            <BpmnProperties element={current} departments={departments} modeling={editor.get('modeling')}
              factory={editor.get('bpmnFactory')} t={t} />
            {current.type !== 'bpmn:SequenceFlow' && current.type !== 'bpmn:EndEvent' && <>
              <label className={css.field}>{t('workflow.connectTarget')}
                <select value={target} onChange={(event) => { setTarget(event.currentTarget.value) }}>
                  <option value="">{t('workflow.selectPlaceholder')}</option>
                  {elements.filter(element => element.id !== current.id && !['bpmn:SequenceFlow', 'bpmn:StartEvent'].includes(element.type))
                    .map(element => <option key={element.id} value={element.id}>{displayName(element)}</option>)}
                </select>
              </label>
              <Button variant="outline" size="sm" onClick={connect}>
                {t(target === '' ? 'workflow.drawConnection' : 'workflow.connect')}
              </Button>
            </>}
            <Button variant="outline" size="sm" onClick={remove}>{t('workflow.removeElement')}</Button>
          </>}
        </fieldset>}
      </div>
    </div>
  </Modal>
}
