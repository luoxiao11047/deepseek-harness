/** Map company workflow properties to standard BPMN documentation. */
import { useCallback, type ChangeEvent } from 'react'
import type { Element } from 'bpmn-js/lib/model/Types.js'
import type BpmnFactory from 'bpmn-js/lib/features/modeling/BpmnFactory.js'
import type Modeling from 'bpmn-js/lib/features/modeling/Modeling.js'
import type { TeamDepartmentConfig } from '@deepseek-ai/dsh-team-workspace/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Input, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { NS } from './locales.ts'
import { businessProperties } from './bpmn-diagram.ts'
import css from './TeamWorkspace.module.css'

type Metadata = Record<string, unknown>
const lines = (value: string): string[] => value.split('\n').map(line => line.trim()).filter(Boolean)
const string = (value: unknown): string => typeof value === 'string' ? value : ''
const multiline = (value: unknown): string => Array.isArray(value) ? value.filter(item => typeof item === 'string').join('\n') : ''

/**
 * Read metadata owned by the BPMN element. Invalid imported documents retain their
 * original documentation until the user explicitly updates a property.
 * @param element - selected node or sequence flow.
 * @returns fields available to the property editor.
 */
const metadata = (element: Element): Metadata => {
  const document = businessProperties(element).documentation?.[0]?.text
  if (typeof document !== 'string') return {}
  try {
    const data: unknown = JSON.parse(document)
    return data !== null && typeof data === 'object' && !Array.isArray(data) ? data as Metadata : {}
  } catch (_error) {
    return {}
  }
}

/**
 * Edit the name, duties, expected results, write scopes, and simple branch predicates.
 * @param props - BPMN model element, supported company assignments and modeling commands.
 * @returns properties of the selected element.
 */
export const BpmnProperties = ({ element, departments, modeling, factory, t }: PropsLocale<typeof NS> & {
  element: Element
  departments: readonly TeamDepartmentConfig[]
  modeling: Pick<Modeling, 'updateProperties' | 'updateLabel'>
  factory: BpmnFactory
}) => {
  const data = metadata(element)
  const { name, sourceRef } = businessProperties(element)
  const { field } = data
  const equals = ['string', 'number', 'boolean'].includes(typeof data.equals) ? data.equals as string | number | boolean : ''
  const conditionType = typeof equals === 'boolean' ? 'boolean' : typeof equals === 'number' ? 'number' : 'string'
  const edge = element.type === 'bpmn:SequenceFlow'
  const conditional = edge && sourceRef?.$type === 'bpmn:ExclusiveGateway'
  const task = element.type === 'bpmn:Task'

  /**
   * Update the selected element's standard BPMN documentation, with undo support.
   * @param fields - fields to send to the workflow parser.
   */
  const write = useCallback((fields: Metadata) => {
    const text = JSON.stringify(fields)
    modeling.updateProperties(element, { documentation: Object.keys(fields).length === 0 ? [] :
      [factory.create('bpmn:Documentation', { text })] })
  }, [element, modeling, factory])

  /**
   * Change one activity property while preserving all other properties.
   * @param key - the activity property.
   * @param value - field value, with blank values removing the override.
   */
  const change = (key: string, value: string | string[]) => {
    const { [key]: _old, ...fields } = data
    if (value.length > 0) fields[key] = value
    write(fields)
  }
  const rename = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    modeling.updateLabel(element, event.currentTarget.value)
  }, [element, modeling])
  const changeField = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const key = event.currentTarget.value
    write(key === '' ? {} : { field: key, equals })
  }, [equals, write])
  const changeEquality = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value
    const number = event.currentTarget.valueAsNumber
    if (conditionType !== 'number' || Number.isFinite(number)) write({ field, equals: conditionType === 'number' ? number : value })
  }, [conditionType, field, write])
  const changeReview = useCallback((required: boolean) => {
    const fields = metadata(element)
    if (required) fields.reviewRequired = true
    else delete fields.reviewRequired
    write(fields)
  }, [element, write])

  return <div className={css.settings}>
    <label className={css.field}>{t('workflow.nodeName')}
      <Input value={name ?? ''} maxLength={200} onChange={rename} />
    </label>
    {task && <>
      <label className={css.field}>{t('member.department')}
        <select value={string(data.departmentId)} onChange={(event) => { change('departmentId', event.currentTarget.value) }}>
          <option value="">{t('member.noDepartment')}</option>
          {departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
        </select>
      </label>
      <label className={css.field}>{t('departments.responsibilities')}
        <textarea className={css.textarea} rows={2} value={string(data.responsibilities)}
          onChange={(event) => { change('responsibilities', event.currentTarget.value) }} />
      </label>
      <label className={css.field}>{t('workflow.deliverables')}
        <textarea className={css.textarea} rows={2} value={multiline(data.deliverables)}
          key={element.id + ':deliverables'} onBlur={(event) => { change('deliverables', lines(event.currentTarget.value)) }}
          onChange={(event) => { change('deliverables', event.currentTarget.value.split('\n')) }} />
      </label>
      <label className={css.field}>{t('workflow.writeScopes')}
        <textarea className={css.textarea} rows={2} value={multiline(data.writeScopes)}
          key={element.id + ':scopes'} onBlur={(event) => { change('writeScopes', lines(event.currentTarget.value)) }}
          onChange={(event) => { change('writeScopes', event.currentTarget.value.split('\n')) }} />
      </label>
      <div className={css.settingsSwitch}>
        <span>{t('workflow.reviewRequired')}</span>
        <Switch checked={data.reviewRequired === true} label={t('workflow.reviewRequired')} onChange={changeReview} />
      </div>
    </>}
    {(task || element.type === 'bpmn:UserTask') && <label className={css.field}>{t('workflow.completion')}
      <textarea className={css.textarea} rows={2} value={string(data.completionCriteria)}
        onChange={(event) => { change('completionCriteria', event.currentTarget.value) }} />
    </label>}
    {conditional && <>
      <label className={css.field}>{t('workflow.conditionField')}
        <Input value={string(field)} maxLength={128} onChange={changeField} />
      </label>
      {typeof field === 'string' && field !== '' && <div className={css.basicGrid}>
        <label className={css.field}>{t('workflow.conditionType')}
          <select value={conditionType} onChange={(event) => {
            const type = event.currentTarget.value
            write({ field, equals: type === 'number' ? 0 : type === 'boolean' ? false : '' })
          }}>
            <option value="string">{t('workflow.string')}</option>
            <option value="number">{t('workflow.number')}</option>
            <option value="boolean">{t('workflow.boolean')}</option>
          </select>
        </label>
        <label className={css.field}>{t('workflow.conditionEquals')}
          {conditionType === 'boolean'
            ? <select value={String(equals)} onChange={(event) => { write({ field, equals: event.currentTarget.value === 'true' }) }}>
              <option value="true">{t('workflow.true')}</option>
              <option value="false">{t('workflow.false')}</option>
            </select>
            : <Input type={conditionType === 'number' ? 'number' : 'text'} value={String(equals)} onChange={changeEquality} />}
        </label>
      </div>}
    </>}
  </div>
}
