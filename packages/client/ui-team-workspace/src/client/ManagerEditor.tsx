/** Edit the general manager's profile identity and instructions. */
import { useCallback, useState, type ChangeEvent } from 'react'
import type { TeamManagerConfig } from '@deepseek-ai/dsh-team-workspace/types'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { AvatarEditor, type AvatarResourceHook, type UploadAvatar } from './MemberAvatar.tsx'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

/**
 * Keep the name, instructions and avatar in one revisioned profile draft.
 * @param props - captured profile fields and guarded save command.
 * @returns the inline general manager settings form.
 */
export const ManagerEditor = ({
  manager, revision, reset, save, saving, stale, writable, failed, busyChanged, uploadAvatar, useResource, t,
}:
  PropsLocale<typeof NS> & {
    manager: TeamManagerConfig | undefined
    revision: number
    reset: () => void
    save: (revision: number, manager: TeamManagerConfig) => Promise<boolean>
    saving: boolean
    stale: boolean
    writable: boolean
    failed: boolean
    busyChanged: (busy: boolean) => void
    uploadAvatar?: UploadAvatar | undefined
    useResource?: AvatarResourceHook | undefined
  }) => {
  const [draft, setDraft] = useState<{ manager: TeamManagerConfig; revision: number } | null>(null)
  const [uploading, setUploading] = useState(false)
  const current = draft?.manager ?? manager
  const name = current?.name ?? ''
  const instructions = current?.instructions ?? ''
  const avatar = current?.avatar
  const conflicted = stale || draft !== null && draft.revision !== revision
  const disabled = saving || conflicted || !writable

  /** Retain the starting revision while editing individual profile fields. */
  const change = useCallback((fields: Partial<TeamManagerConfig>) => {
    setDraft(previous => ({ revision: previous?.revision ?? revision, manager: {
      ...previous?.manager ?? manager, ...fields,
    } }))
  }, [manager, revision])
  const rename = useCallback((event: ChangeEvent<HTMLInputElement>) => { change({ name: event.currentTarget.value }) }, [change])
  const changeAvatar = useCallback((next: TeamManagerConfig['avatar']) => {
    setDraft((previous) => {
      const profile = { ...previous?.manager ?? manager }
      if (next === undefined) delete profile.avatar
      else profile.avatar = next
      return { revision: previous?.revision ?? revision, manager: profile }
    })
  }, [manager, revision])
  const uploadBusy = useCallback((busy: boolean) => {
    if (busy) setDraft(previous => previous ?? { manager: { ...manager }, revision })
    setUploading(busy)
    busyChanged(busy)
  }, [manager, revision, busyChanged])
  const discard = useCallback(() => {
    if (saving || uploading) return
    setDraft(null)
    reset()
  }, [saving, uploading, reset])

  /** Save only entered overrides for the default manager identity and instructions. */
  const submit = async () => {
    if (draft === null || uploading || disabled) return
    const next = { ...draft.manager }
    if (name.trim() === '') delete next.name
    else next.name = name.trim()
    if (instructions.trim() === '') delete next.instructions
    else next.instructions = instructions.trim()
    if (await save(draft.revision, next)) setDraft(null)
  }

  return <form className={`${css.card} ${css.settings}`} aria-label={t('manager.edit')}
    onSubmit={(event) => { event.preventDefault(); void submit() }}>
    <div className={css.agentHeading}><h2>{t('coordinator')}</h2></div>
    {conflicted && <p className={css.error} role="alert">{t('manager.conflict')}</p>}
    {!conflicted && failed && <p className={css.error} role="alert">{t('settings.saveFailed')}</p>}
    {uploadAvatar !== undefined && <AvatarEditor manager name={name || t('coordinator')} avatar={avatar}
      savedAvatar={manager?.avatar} useResource={useResource} upload={uploadAvatar}
      disabled={disabled} change={changeAvatar} busyChanged={uploadBusy} t={t} />}
    <label className={css.field}>{t('member.name')}
      <Input value={name} placeholder={t('coordinator')} maxLength={200} readOnly={disabled}
        onChange={rename} />
    </label>
    <label className={css.field}>{t('manager.instructions')}
      <textarea className={css.textarea} rows={8} value={instructions} maxLength={16384} readOnly={disabled}
        onChange={(event) => { change({ instructions: event.currentTarget.value }) }} />
    </label>
    <p className={css.meta}>{t('manager.instructionsHint')}</p>
    <div className={css.managerActions}>
      <Button disabled={saving || uploading || draft === null && !stale && !failed} onClick={discard}>{t('cancel')}</Button>
      <Button type="submit" variant="primary" disabled={disabled || uploading || draft === null}>{t('manager.save')}</Button>
    </div>
  </form>
}
