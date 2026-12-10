/** Author guidance and exact saved workflow references for one department. */
import { useCallback } from 'react'
import { Checkbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamDepartmentProfile, TeamWorkflowTemplate } from '@deepseek-ai/dsh-team-workspace/client'
import { GUIDANCE_LIMIT } from './CompanyPolicyEditor.tsx'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

const WorkflowChoice = ({ template, checked, disabled, toggle, t }: PropsLocale<typeof NS> & {
  template: TeamWorkflowTemplate
  checked: boolean
  disabled: boolean
  toggle: (template: TeamWorkflowTemplate, selected: boolean) => void
}) => {
  const change = useCallback((selected: boolean) => { toggle(template, selected) }, [template, toggle])
  return <Checkbox className={css.workflowReference} label={`${template.name} · ${t('workflow.version', { version: template.version })}`}
    checked={checked} disabled={disabled} onChange={change} />
}

/**
 * Edit department guidance and select each reusable workflow by identity and version.
 * @param props - current profile draft, saved templates and field changes.
 * @returns department guidance fields and saved template choices.
 */
export const DepartmentProfileEditor = ({ profile, templates, disabled, change, t }: PropsLocale<typeof NS> & {
  profile: TeamDepartmentProfile
  templates: readonly TeamWorkflowTemplate[]
  disabled: boolean
  change: (fields: Partial<Omit<TeamDepartmentProfile, 'departmentId'>>) => void
}) => {
  const toggle = useCallback((template: TeamWorkflowTemplate, selected: boolean) => {
    const next = (profile.workflows ?? []).filter(ref => ref.templateId !== template.id || ref.version !== template.version)
    change({ workflows: selected ? [...next, { templateId: template.id, version: template.version }] : next })
  }, [change, profile.workflows])

  return <div className={css.settings}>
    <label className={css.field}>{t('departments.instructions')}
      <textarea className={css.textarea} rows={4} maxLength={GUIDANCE_LIMIT} value={profile.instructions ?? ''}
        readOnly={disabled} onChange={(event) => { change({ instructions: event.currentTarget.value }) }} />
    </label>
    <label className={css.field}>{t('departments.knowledge')}
      <textarea className={css.textarea} rows={3} maxLength={GUIDANCE_LIMIT} value={profile.knowledge ?? ''}
        readOnly={disabled} onChange={(event) => { change({ knowledge: event.currentTarget.value }) }} />
    </label>
    <label className={css.field}>{t('departments.acceptance')}
      <textarea className={css.textarea} rows={3} maxLength={GUIDANCE_LIMIT} value={profile.acceptanceCriteria ?? ''}
        readOnly={disabled} onChange={(event) => { change({ acceptanceCriteria: event.currentTarget.value }) }} />
    </label>
    <fieldset className={css.form} disabled={disabled}>
      <legend>{t('departments.workflows')}</legend>
      {templates.length === 0 && <p className={css.meta}>{t('workflow.empty')}</p>}
      {templates.map(template => <WorkflowChoice key={`${template.id}:${template.version}`} template={template}
        checked={profile.workflows?.some(ref => ref.templateId === template.id && ref.version === template.version) ?? false}
        disabled={disabled} toggle={toggle} t={t} />)}
    </fieldset>
  </div>
}
