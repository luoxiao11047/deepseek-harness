/** Stage one member's MCP configuration and write-only HTTP authorization. */
import { useCallback, useRef, useState, type ChangeEvent } from 'react'
import { validateCapabilities, type MemberMcp } from '@deepseek-ai/dsh-team-workspace/capabilities'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, Checkbox, Input, Modal, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { changeMcpAuthorization, hasMcpAuthorization, type PendingMcpKey } from './mcp-auth.ts'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

/** MCP form input and local confirmation actions. */
export interface MemberMcpEditorProps extends PropsLocale<typeof NS> {
  source?: MemberMcp
  peers: readonly MemberMcp[]
  disabled: boolean
  /**
   * Stage a validated server without writing the profile or credential store.
   * @param server - server containing only credential references.
   * @param key - new write-only credential, absent when retaining existing authorization.
   */
  accept: (server: MemberMcp, key?: PendingMcpKey) => void
  /** Discard this server edit and return to its member. */
  close: () => void
}

/**
 * Edit a server without writing profile settings or credentials until its member is saved.
 * @param props - current server, sibling names and member-owned draft actions.
 * @returns the MCP configuration dialog.
 */
export const MemberMcpEditor = ({ source, peers, disabled, accept, close, t }: MemberMcpEditorProps) => {
  const [draft, setDraft] = useState<MemberMcp>(() => source ?? {
    name: '', enabled: true, transport: 'stdio', command: '', args: [], env: '{}', cwd: '', url: '', headers: '{}', timeoutMs: 60000,
  })
  const [argumentsJson, setArgumentsJson] = useState(() => JSON.stringify(draft.args))
  const [apiKey, setApiKey] = useState('')
  const [removeAuthorization, setRemoveAuthorization] = useState(false)
  const [error, setError] = useState(false)
  const pendingKey = useRef<PendingMcpKey | undefined>(undefined)
  const authorizationExists = hasMcpAuthorization(source?.headers ?? '{}')

  /** Merge one local field and clear a previous validation report. */
  const update = useCallback((patch: Partial<MemberMcp>) => {
    setDraft(current => ({ ...current, ...patch }))
    setError(false)
  }, [])

  const selectStdio = useCallback(() => { update({ transport: 'stdio' }) }, [update])
  const selectHttp = useCallback(() => { update({ transport: 'streamable-http' }) }, [update])
  const changeName = useCallback((event: ChangeEvent<HTMLInputElement>) => { update({ name: event.currentTarget.value }) }, [update])
  const changeCommand = useCallback((event: ChangeEvent<HTMLInputElement>) => { update({ command: event.currentTarget.value }) }, [update])
  const changeCwd = useCallback((event: ChangeEvent<HTMLInputElement>) => { update({ cwd: event.currentTarget.value }) }, [update])
  const changeUrl = useCallback((event: ChangeEvent<HTMLInputElement>) => { update({ url: event.currentTarget.value }) }, [update])
  const changeApiKey = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setApiKey(event.currentTarget.value)
    setError(false)
  }, [])
  const changeTimeout = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    update({ timeoutMs: Number(event.currentTarget.value) })
  }, [update])
  const changeEnabled = useCallback((enabled: boolean) => { update({ enabled }) }, [update])

  /** Validate the complete server list before staging this server in its member. */
  const confirm = useCallback(() => {
    try {
      const rawArgs: unknown = JSON.parse(argumentsJson)
      if (!Array.isArray(rawArgs) || !rawArgs.every((value: unknown): value is string => typeof value === 'string')) throw new Error('Invalid arguments')
      const entered = draft.transport === 'streamable-http' && !removeAuthorization ? apiKey.trim() : ''
      if (entered && pendingKey.current?.value !== entered) pendingKey.current = {
        reference: `TEAM_MCP_${randomUUID().replaceAll('-', '')}`, value: entered,
      }
      const key = entered ? pendingKey.current : undefined
      const candidate: MemberMcp = {
        ...draft, name: draft.name.trim(), command: draft.command.trim(), url: draft.url.trim(), args: rawArgs,
        headers: draft.transport === 'stdio' ? '{}' : key || removeAuthorization ? changeMcpAuthorization(draft.headers, key) : draft.headers,
      }
      const checked = validateCapabilities({ skills: [], mcp: [...peers, candidate] })
      const server = checked.mcp.at(-1)
      if (!server) throw new Error('Missing server')
      accept(server, key)
    } catch (_error) { setError(true) }
  }, [accept, apiKey, argumentsJson, draft, peers, removeAuthorization])

  return (
    <Modal open title={t(source ? 'mcp.edit' : 'mcp.add')} closeLabel={t('close')} onClose={close}
      className={css.capabilityDialog ?? ''} contentClassName={css.memberEditorContent ?? ''} footer={(
        <><Button onClick={close}>{t('cancel')}</Button>
          <Button variant="primary" disabled={disabled} onClick={confirm}>{t('resource.confirm')}</Button></>
      )}>
      <div className={css.form}>
        <div role="group" aria-label={t('mcp.transport')} className={css.actions}>
          {(['stdio', 'streamable-http'] as const).map(transport => (
            <Button key={transport} aria-pressed={draft.transport === transport} disabled={disabled}
              onClick={transport === 'stdio' ? selectStdio : selectHttp}>{t(transport === 'stdio' ? 'mcp.stdio' : 'mcp.http')}</Button>
          ))}
        </div>
        <label className={css.field}>{t('mcp.name')}<Input value={draft.name} disabled={disabled}
          onChange={changeName} /><span className={css.meta}>{t('mcp.nameHint')}</span></label>
        {draft.transport === 'stdio' ? (
          <>
            <label className={css.field}>{t('mcp.command')}<Input value={draft.command} disabled={disabled}
              onChange={changeCommand} /></label>
            <label className={css.field}>{t('mcp.args')}<textarea className={css.textarea} rows={2} value={argumentsJson} disabled={disabled}
              onChange={(event) => { setArgumentsJson(event.currentTarget.value); setError(false) }} /></label>
            <label className={css.field}>{t('mcp.env')}<textarea className={css.textarea} rows={3} value={draft.env} disabled={disabled}
              onChange={(event) => { update({ env: event.currentTarget.value }) }} /><span className={css.meta}>{t('mcp.references')}</span></label>
            <label className={css.field}>{t('mcp.cwd')}<Input value={draft.cwd} disabled={disabled}
              onChange={changeCwd} /></label>
          </>
        ) : (
          <>
            <label className={css.field}>{t('mcp.url')}<Input value={draft.url} disabled={disabled}
              onChange={changeUrl} /></label>
            <label className={css.field}>{t('mcp.headers')}<textarea className={css.textarea} rows={3} value={draft.headers} disabled={disabled}
              onChange={(event) => { update({ headers: event.currentTarget.value }) }} /><span className={css.meta}>{t('mcp.references')}</span></label>
            <label className={css.field}>{t('mcp.apiKey')}<Input type="password" autoComplete="new-password" value={apiKey}
              disabled={disabled || removeAuthorization} onChange={changeApiKey}
              placeholder={t(authorizationExists ? 'mcp.keepKey' : 'mcp.optionalKey')} /></label>
            {authorizationExists && <Checkbox label={t('mcp.removeKey')} checked={removeAuthorization} disabled={disabled}
              onChange={setRemoveAuthorization} />}
          </>
        )}
        <label className={css.field}>{t('mcp.timeout')}<Input type="number" min={1} max={600000} value={String(draft.timeoutMs)}
          disabled={disabled} onChange={changeTimeout} /></label>
        <div className={css.settingsSwitch}>
          <span>{t('resource.enabled')}</span>
          <Switch label={t('resource.enabled')} checked={draft.enabled} disabled={disabled} onChange={changeEnabled} />
        </div>
        {error && <p role="alert" className={css.error}>{t('mcp.invalid')}</p>}
      </div>
    </Modal>
  )
}
