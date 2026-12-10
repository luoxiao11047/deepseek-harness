/** Skills and MCP additions staged with the enclosing profile draft. */
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { SKILL_BYTES, validateCapabilities, type MemberCapabilities, type MemberMcp } from '@deepseek-ai/dsh-team-workspace/capabilities'
import { importSkill } from '@deepseek-ai/dsh-team-workspace/skill-bundle'
import { Button, IconArchiveOutlineRegular, IconEditOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular, Modal, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import { MemberMcpEditor } from './MemberMcpEditor.tsx'
import type { PendingMcpKey } from './mcp-auth.ts'
import css from './TeamWorkspace.module.css'

const EMPTY_CAPABILITIES: MemberCapabilities = { skills: [], mcp: [] }
type ResourceKind = 'skills' | 'mcp'
type ResourceRowProps = PropsLocale<typeof NS> & {
  locked: boolean
  requestRemoval: (kind: ResourceKind, name: string) => void
  changeEnabled: (name: string, enabled: boolean) => void
}

const MemberSkillRow = ({ skill, locked, t, selectFile, requestRemoval, changeEnabled }: ResourceRowProps & {
  skill: MemberCapabilities['skills'][number]
  selectFile: (name: string) => void
}) => {
  const toggle = useCallback((enabled: boolean) => { changeEnabled(skill.name, enabled) }, [changeEnabled, skill.name])
  const replace = useCallback(() => { selectFile(skill.name) }, [selectFile, skill.name])
  const remove = useCallback(() => { requestRemoval('skills', skill.name) }, [requestRemoval, skill.name])
  return (
    <li className={css.member}>
      <div className={css.identity}><strong>{skill.name}</strong><span className={css.meta}>{t('skills.files', { count: Object.keys(skill.files).length })}</span><p className={css.prose}>{skill.description}</p></div>
      <div className={css.memberActions}>
        <Switch label={t('resource.toggle', { name: skill.name })} checked={skill.enabled} disabled={locked}
          onChange={toggle} />
        <Tooltip label={t('skills.replace', { name: skill.name })} portal><Button size="sm" icon={<IconArchiveOutlineRegular />} aria-label={t('skills.replace', { name: skill.name })} disabled={locked} onClick={replace} /></Tooltip>
        <Tooltip label={t('resource.remove', { name: skill.name })} portal><Button size="sm" icon={<IconTrashOutlineRegular />} aria-label={t('resource.remove', { name: skill.name })} disabled={locked} onClick={remove} /></Tooltip>
      </div>
    </li>
  )
}

const MemberMcpRow = ({ server, locked, t, editServer, requestRemoval, changeEnabled }: ResourceRowProps & {
  server: MemberMcp
  editServer: (source: MemberMcp) => void
}) => {
  const toggle = useCallback((enabled: boolean) => { changeEnabled(server.name, enabled) }, [changeEnabled, server.name])
  const edit = useCallback(() => { editServer(server) }, [editServer, server])
  const remove = useCallback(() => { requestRemoval('mcp', server.name) }, [requestRemoval, server.name])
  return (
    <li className={css.member}>
      <div className={css.identity}><strong>{server.name}</strong><span className={css.meta}>{t(server.transport === 'stdio' ? 'mcp.stdio' : 'mcp.http')}</span><p className={css.prose}>{server.transport === 'stdio' ? server.command : server.url}</p></div>
      <div className={css.memberActions}>
        <Switch label={t('resource.toggle', { name: server.name })} checked={server.enabled} disabled={locked}
          onChange={toggle} />
        <Tooltip label={t('resource.edit', { name: server.name })} portal><Button size="sm" icon={<IconEditOutlineRegular />} aria-label={t('resource.edit', { name: server.name })} disabled={locked} onClick={edit} /></Tooltip>
        <Tooltip label={t('resource.remove', { name: server.name })} portal><Button size="sm" icon={<IconTrashOutlineRegular />} aria-label={t('resource.remove', { name: server.name })} disabled={locked} onClick={remove} /></Tooltip>
      </div>
    </li>
  )
}

type Preview = { department: string; inherited: MemberCapabilities; effective: MemberCapabilities | null }

const EffectiveResources = ({ preview, personal, t }: PropsLocale<typeof NS> & { preview: Preview; personal: MemberCapabilities }) => {
  const { department, inherited, effective } = preview
  const sections = effective === null ? [] : (['skills', 'mcp'] as const).map(kind => ({
    kind,
    resources: effective[kind],
    inherited: new Set(inherited[kind].map(resource => resource.name)),
    personal: new Set(personal[kind].map(resource => resource.name)),
  }))
  return <section className={css.editorSection} aria-label={t('composition.resources')}>
    <h3>{t('composition.resources')}</h3>
    {effective === null ? <p className={css.error} role="alert">{t('composition.previewFailed')}</p> :
      sections.map(section => section.resources.length > 0 && <ul className={css.roster} key={section.kind}
        aria-label={t(section.kind === 'skills' ? 'skills.title' : 'mcp.title')}>
        {section.resources.map((resource) => {
          const own = section.personal.has(resource.name)
          const shared = section.inherited.has(resource.name)
          return <li key={resource.name} className={css.member}>
            <div className={css.identity}>
              <strong>{resource.name}</strong>
              <span className={css.meta}>{own && shared ? t('composition.resourceOverride', { name: department })
                : shared ? t('composition.departmentSource', { name: department }) : t('composition.personalResource')}</span>
            </div>
            <span className={css.meta}>{t(resource.enabled ? 'member.active' : 'member.disabled')}</span>
          </li>
        })}
      </ul>)}
  </section>
}

/** Draft resources and actions owned by one department or employee editor. */
export interface MemberResourcesProps extends PropsLocale<typeof NS> {
  value: MemberCapabilities | undefined
  disabled: boolean
  preview?: Preview
  /**
   * Stage resources and a newly allocated credential without persisting either.
   * @param value - replacement resource draft.
   * @param key - write-only credential staged with the enclosing member.
   */
  change: (value: MemberCapabilities, key?: PendingMcpKey) => void
  /**
   * Prevent closing or saving the editor while its selected file is being read.
   * @param busy - whether a skill import is in progress.
   */
  busyChanged: (busy: boolean) => void
}

/**
 * Import skill files and stage independent resource toggles, edits and removals.
 * @param props - capability draft, optional effective resources and localized actions.
 * @returns skill and MCP configuration sections.
 */
export const MemberResources = ({ value, disabled, preview, change, busyChanged, t }: MemberResourcesProps) => {
  const capabilities = value ?? EMPTY_CAPABILITIES
  const [mcpEditor, setMcpEditor] = useState<{ source?: MemberMcp } | null>(null)
  const [removing, setRemoving] = useState<{ kind: 'skills' | 'mcp'; name: string } | null>(null)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const replacing = useRef<string | undefined>(undefined)
  const generation = useRef(0)
  const locked = disabled || importing || mcpEditor !== null || removing !== null

  /** Start a fresh file selection or replace the selected saved skill bundle. */
  const selectFile = useCallback((name?: string) => {
    replacing.current = name
    fileInput.current?.click()
  }, [])
  const importFile = useCallback(() => { selectFile() }, [selectFile])

  /** Validate uploaded bytes before exposing the imported bundle in the draft. */
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || disabled || importing) return
    const ownGeneration = ++generation.current
    setImporting(true)
    setImportError(false)
    busyChanged(true)
    try {
      if (file.size > SKILL_BYTES || !file.name.toLowerCase().endsWith('.zip')) throw new Error('Invalid skill upload')
      const skill = importSkill(file.name, new Uint8Array(await file.arrayBuffer()))
      const skills = capabilities.skills.filter(item => item.name !== replacing.current)
      const checked = validateCapabilities({ ...capabilities, skills: [...skills, skill] })
      if (generation.current === ownGeneration) change(checked)
    } catch (_error) {
      if (generation.current === ownGeneration) setImportError(true)
    } finally {
      if (generation.current === ownGeneration) setImporting(false)
      busyChanged(false)
    }
  }

  /** Remove the selected addition from the draft after confirmation. */
  const confirmRemoval = useCallback(() => {
    if (!removing) return
    const { kind, name } = removing
    change(kind === 'skills' ? { ...capabilities, skills: capabilities.skills.filter(item => item.name !== name) }
      : { ...capabilities, mcp: capabilities.mcp.filter(item => item.name !== name) })
    setRemoving(null)
  }, [capabilities, change, removing])

  const requestRemoval = useCallback((kind: ResourceKind, name: string) => { setRemoving({ kind, name }) }, [])
  const cancelRemoval = useCallback(() => { setRemoving(null) }, [])
  const addServer = useCallback(() => { setMcpEditor({}) }, [])
  const editServer = useCallback((source: MemberMcp) => { setMcpEditor({ source }) }, [])
  const closeEditor = useCallback(() => { setMcpEditor(null) }, [])
  const acceptServer = useCallback((server: MemberMcp, key?: PendingMcpKey) => {
    const mcp = capabilities.mcp.filter(item => item.name !== mcpEditor?.source?.name)
    change({ ...capabilities, mcp: [...mcp, server] }, key)
    setMcpEditor(null)
  }, [capabilities, change, mcpEditor])
  const changeSkillEnabled = useCallback((name: string, enabled: boolean) => {
    change({ ...capabilities, skills: capabilities.skills.map(item => item.name === name ? { ...item, enabled } : item) })
  }, [capabilities, change])
  const changeMcpEnabled = useCallback((name: string, enabled: boolean) => {
    change({ ...capabilities, mcp: capabilities.mcp.map(item => item.name === name ? { ...item, enabled } : item) })
  }, [capabilities, change])

  useEffect(() => () => { generation.current++ }, [])

  return (
    <>
      <section className={css.editorSection} aria-label={t('skills.title')}>
        <div className={css.sectionHead}><h3>{t('skills.title')}</h3>
          <Button size="sm" variant="outline" icon={<IconArchiveOutlineRegular />} disabled={locked} onClick={importFile}>{t('skills.import')}</Button>
        </div>
        <input ref={fileInput} type="file" accept=".zip" hidden disabled={locked} aria-label={t('skills.file')} onChange={(event) => { void upload(event) }} />
        {importing && <p role="status" className={css.meta}>{t('skills.importing')}</p>}
        {importError && <p role="alert" className={css.error}>{t('skills.invalid')}</p>}
        {capabilities.skills.length === 0 ? <p className={css.meta}>{t('skills.empty')}</p> : (
          <ul className={css.roster}>{capabilities.skills.map(skill => (
            <MemberSkillRow key={skill.name} skill={skill} locked={locked} t={t}
              selectFile={selectFile} requestRemoval={requestRemoval} changeEnabled={changeSkillEnabled} />
          ))}</ul>
        )}
      </section>
      <section className={css.editorSection} aria-label={t('mcp.title')}>
        <div className={css.sectionHead}><h3>{t('mcp.title')}</h3>
          <Button size="sm" variant="outline" icon={<IconPlusOutlineRegular />} disabled={locked} onClick={addServer}>{t('mcp.add')}</Button>
        </div>
        {capabilities.mcp.length === 0 ? <p className={css.meta}>{t('mcp.empty')}</p> : (
          <ul className={css.roster}>{capabilities.mcp.map(server => (
            <MemberMcpRow key={server.name} server={server} locked={locked} t={t}
              editServer={editServer} requestRemoval={requestRemoval} changeEnabled={changeMcpEnabled} />
          ))}</ul>
        )}
      </section>
      {preview !== undefined && <EffectiveResources preview={preview} personal={capabilities} t={t} />}
      {mcpEditor !== null && <MemberMcpEditor {...mcpEditor}
        peers={capabilities.mcp.filter(item => item.name !== mcpEditor.source?.name)} disabled={disabled} t={t}
        close={closeEditor} accept={acceptServer} />}
      {removing !== null && <Modal open title={t('resource.removeTitle')} closeLabel={t('close')} onClose={cancelRemoval} footer={(
        <><Button onClick={cancelRemoval}>{t('cancel')}</Button><Button variant="primary" disabled={disabled} onClick={confirmRemoval}>{t('resource.removeTitle')}</Button></>
      )}><p className={css.prose}>{t('resource.removeConfirm', { name: removing.name })}</p></Modal>}
    </>
  )
}
