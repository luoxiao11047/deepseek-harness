/** Explicit user acknowledgement of an ambiguous assignment. */
import { useCallback, useRef, useState } from 'react'
import { Button, IconWarningOutlineRegular, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ReleaseTeamAssignment } from '@deepseek-ai/dsh-team-workspace/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

type RecoveryProps = PropsLocale<typeof NS> & {
  memberName: string
  requestId: string
  revision: number
  release: (request: ReleaseTeamAssignment) => Promise<string | null>
}

/**
 * Confirm recovery against the request identity and revision the user opened.
 * @param props - the member, unresolved request, revision, and acknowledgement command.
 * @returns the member's recovery action and its confirmation while open.
 */
export const AssignmentRecovery = ({ memberName, requestId, revision, release, t }: RecoveryProps) => {
  const [request, setRequest] = useState<ReleaseTeamAssignment | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)

  /** Close the confirmation when no acknowledgement is in flight. */
  const close = useCallback(() => {
    if (!lock.current) setRequest(null)
  }, [])

  /** Submit exactly the request and workspace revision shown at launch. */
  const confirm = useCallback(async () => {
    if (request === null || lock.current) return
    lock.current = true
    setSaving(true)
    setError(null)
    try {
      const failure = await release(request)
      if (failure === null) setRequest(null)
      else setError(failure)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      lock.current = false
      setSaving(false)
    }
  }, [release, request])

  const open = useCallback(() => {
    setError(null)
    setRequest({ expectedRevision: revision, requestId })
  }, [revision, requestId])
  const confirmRecovery = useCallback(() => { void confirm() }, [confirm])

  return (
    <>
      <Tooltip label={t('recovery.title')} portal>
        <Button size="sm" icon={<IconWarningOutlineRegular />} aria-label={t('recovery.open', { name: memberName })}
          aria-haspopup="dialog" onClick={open} />
      </Tooltip>
      <Modal open={request !== null} tone="warning" title={t('recovery.title')} closeLabel={t('close')} onClose={close}
        footer={(
          <>
            <Button variant="outline" disabled={saving} data-modal-autofocus onClick={close}>{t('cancel')}</Button>
            <Button variant="primary" disabled={saving} onClick={confirmRecovery}>{t('recovery.title')}</Button>
          </>
        )}>
        <p className={css.prose}>{t('recovery.check', { name: memberName })}</p>
        <p className={css.prose}>{t('recovery.effect')}</p>
        {error !== null && <p role="alert" className={css.error}>{t('recovery.error', { message: error })}</p>}
      </Modal>
    </>
  )
}
