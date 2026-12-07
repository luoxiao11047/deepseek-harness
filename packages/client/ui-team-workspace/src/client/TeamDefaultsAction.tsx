/** Explicitly apply the profile roster to an unconfigured conversation. */
import { useCallback, useRef, useState } from 'react'
import { Button, IconUsersOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

type DefaultsActionProps = PropsLocale<typeof NS> & { applyDefaults: () => Promise<string | null> }

/**
 * Apply the global roster once and display any failure beside the action.
 * @param props - command for the offered revision and localized labels.
 * @returns the explicit global roster action.
 */
export const TeamDefaultsAction = ({ applyDefaults, t }: DefaultsActionProps) => {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lock = useRef(false)

  /** Send the roster against the displayed revision. */
  const apply = useCallback(async () => {
    if (lock.current) return
    lock.current = true
    setSaving(true)
    setError(null)
    try {
      setError(await applyDefaults())
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      lock.current = false
      setSaving(false)
    }
  }, [applyDefaults])

  const applyRoster = useCallback(() => { void apply() }, [apply])

  return (
    <div className={css.actions}>
      <Button size="sm" variant="outline" icon={<IconUsersOutlineRegular />} disabled={saving} onClick={applyRoster}>
        {t('team.useGlobal')}
      </Button>
      {error !== null && <p className={css.error} role="alert">{t('team.applyError', { message: error })}</p>}
    </div>
  )
}
