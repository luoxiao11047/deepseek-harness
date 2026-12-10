/** Company guidance authored independently of the manager and employee profiles. */
import { useCallback, useId, useState, type SubmitEvent } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TeamCompanyPolicy } from '@deepseek-ai/dsh-team-workspace/client'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

/** Maximum characters in a single company or department guidance field. */
export const GUIDANCE_LIMIT = 16_384

/**
 * Keep company guidance in a draft anchored to the revision first edited.
 * @param props - accepted policy, shared save state and revision-fenced action.
 * @returns the company policy settings form.
 */
export const CompanyPolicyEditor = ({ company, revision, writable, saving, failure, save, reset, t }:
  PropsLocale<typeof NS> & {
    company: TeamCompanyPolicy | undefined
    revision: number
    writable: boolean
    saving: boolean
    failure: 'conflict' | 'failed' | null
    save: (revision: number, policy: TeamCompanyPolicy) => Promise<boolean>
    reset: () => void
  }) => {
  const heading = useId()
  const [draft, setDraft] = useState<{ policy: TeamCompanyPolicy; revision: number } | null>(null)
  const current = draft?.policy ?? company
  const conflict = draft !== null && (draft.revision !== revision || failure === 'conflict')
  const disabled = !writable || saving || conflict

  const change = (fields: Partial<TeamCompanyPolicy>) => {
    setDraft(previous => ({ revision: previous?.revision ?? revision, policy: { ...previous?.policy ?? company, ...fields } }))
  }
  const discard = useCallback(() => {
    setDraft(null)
    reset()
  }, [reset])
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (draft === null || disabled) return
    const instructions = draft.policy.instructions?.trim()
    const knowledge = draft.policy.knowledge?.trim()
    if (await save(draft.revision, { ...(instructions && { instructions }), ...(knowledge && { knowledge }) })) discard()
  }

  return <form className={`${css.card} ${css.settings}`} aria-labelledby={heading} onSubmit={(event) => { void submit(event) }}>
    <div className={css.agentHeading}><h2 id={heading}>{t('company.policy')}</h2></div>
    {draft !== null && (conflict || failure === 'failed') && <p role="alert" className={css.error}>
      {t(conflict ? 'manager.conflict' : 'company.saveFailed')}
    </p>}
    <label className={css.field}>{t('company.instructions')}
      <textarea className={css.textarea} rows={4} maxLength={GUIDANCE_LIMIT} value={current?.instructions ?? ''}
        readOnly={disabled} onChange={(event) => { change({ instructions: event.currentTarget.value }) }} />
    </label>
    <label className={css.field}>{t('company.knowledge')}
      <textarea className={css.textarea} rows={3} maxLength={GUIDANCE_LIMIT} value={current?.knowledge ?? ''}
        readOnly={disabled} onChange={(event) => { change({ knowledge: event.currentTarget.value }) }} />
    </label>
    <div className={css.managerActions}>
      <Button disabled={saving || draft === null} onClick={discard}>{t('cancel')}</Button>
      <Button type="submit" variant="primary" disabled={disabled || draft === null}>{t('company.save')}</Button>
    </div>
  </form>
}
