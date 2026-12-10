/** Company identity images and local previews for roster editing. */
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { EncodedImageAttachment, ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Button, IconUsersOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { bytesToBase64 } from '@deepseek-ai/dsh-util-crypto'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    /** A temporary URL held by consumers of the authorized image. */
    'team-avatar': string
  }
}

/** Standard framework reader shared by the company identity surfaces. */
export type AvatarResourceHook = PropsRuntime<'main'>['useResource']

/** Upload an image to the current company profile before saving its reference. */
export type UploadAvatar = (image: EncodedImageAttachment, signal: AbortSignal) => Promise<ImageAttachmentRef>

const mediaTypes: readonly ImageMediaType[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

type AvatarProps = {
  name: string
  avatar?: ImageAttachmentRef | undefined
  rootId?: SessionId | undefined
  useResource?: AvatarResourceHook | undefined
  compact?: boolean
  manager?: boolean
}

const AvatarImage = ({ name, url, compact, manager }: Pick<AvatarProps, 'name' | 'compact' | 'manager'> & { url?: string | undefined }) => {
  const [failed, setFailed] = useState(false)
  return (
    <span className={css.agentAvatar} data-compact={compact || undefined} aria-hidden="true">
      {url !== undefined && !failed
        ? <img src={url} alt="" onError={() => { setFailed(true) }} />
        : manager ? <IconUsersOutlineRegular size={compact ? 16 : 20} /> : Array.from(name.trim())[0]}
    </span>
  )
}

const ResourceAvatar = ({ avatar, rootId, useResource, ...display }: AvatarProps & {
  avatar: ImageAttachmentRef
  useResource: AvatarResourceHook
}) => {
  const segments = rootId === undefined ? ['profile'] : ['session', rootId]
  const address = `dsh-resource://team-avatar/${[...segments, avatar.attachmentId, avatar.mediaType].map(encodeURIComponent).join('/')}`
  const image = useResource<'team-avatar'>(address)
  return <AvatarImage key={image.value ?? address} {...display} url={image.value} />
}

/**
 * Render an authorized roster image with a neutral fallback.
 * @param props - stable identity and optional historical scope.
 * @returns the avatar for an adjacent name.
 */
export const MemberAvatar = ({ avatar, useResource, rootId, ...display }: AvatarProps) =>
  avatar === undefined || useResource === undefined ? <AvatarImage {...display} />
    : <ResourceAvatar {...display} avatar={avatar} useResource={useResource} rootId={rootId} />

/**
 * Upload a supported image and retain a preview for the current unsaved edit.
 * @param props - local identity, authorized upload and draft change commands.
 * @returns a centered avatar that opens the image picker, with upload feedback and removal.
 */
export const AvatarEditor = ({ name, avatar, savedAvatar, useResource, upload, change, busyChanged, disabled, manager, t }:
  Pick<AvatarProps, 'name' | 'avatar' | 'useResource' | 'manager'> & PropsLocale<typeof NS> & {
    savedAvatar?: ImageAttachmentRef | undefined
    upload: UploadAvatar
    change: (avatar: ImageAttachmentRef | undefined) => void
    busyChanged: (busy: boolean) => void
    disabled: boolean
  }) => {
  const input = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [preview, setPreview] = useState<{ file: File; attachmentId: ImageAttachmentRef['attachmentId'] }>()
  const [url, setUrl] = useState<{ file: File; value: string }>()
  useEffect(() => () => { active.current?.abort() }, [])
  useEffect(() => {
    if (preview === undefined) return
    const value = URL.createObjectURL(preview.file)
    setUrl({ file: preview.file, value })
    return () => { URL.revokeObjectURL(value) }
  }, [preview])

  /**
   * Read one local file and stage only the normalized attachment reference.
   * @param event - the file input's selected image.
   */
  const select = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined || disabled || active.current !== null) return
    const mediaType = mediaTypes.find(type => type === file.type)
    if (mediaType === undefined) {
      setError(true)
      return
    }
    const request = new AbortController()
    active.current = request
    setBusy(true)
    setError(false)
    busyChanged(true)
    try {
      const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()))
      request.signal.throwIfAborted()
      const result = await upload({ mediaType, data, name: file.name }, request.signal)
      request.signal.throwIfAborted()
      setPreview({ file, attachmentId: result.attachmentId })
      change(result)
    } catch (_error) {
      if (!request.signal.aborted) setError(true)
    } finally {
      if (!request.signal.aborted) {
        active.current = null
        setBusy(false)
        busyChanged(false)
      }
    }
  }

  const previewUrl = preview !== undefined && url !== undefined
    && avatar?.attachmentId === preview.attachmentId && url.file === preview.file
    ? url.value : undefined
  const openFile = useCallback(() => { input.current?.click() }, [])
  const remove = useCallback(() => {
    setPreview(undefined)
    setUrl(undefined)
    setError(false)
    change(undefined)
  }, [change])
  const pickerLabel = t(busy ? 'avatar.uploading' : avatar === undefined ? 'avatar.upload' : 'avatar.change')
  return <div className={css.avatarEditor}>
    <Tooltip label={pickerLabel} side="bottom" disabled={disabled || busy} portal>
      <Button className={css.avatarPicker} aria-label={pickerLabel} aria-busy={busy}
        disabled={disabled || busy} onClick={openFile}>
        {previewUrl === undefined
          ? <MemberAvatar name={name} avatar={savedAvatar?.attachmentId === avatar?.attachmentId ? savedAvatar : undefined}
            useResource={useResource} {...manager === undefined ? {} : { manager }} />
          : <AvatarImage key={previewUrl} name={name} url={previewUrl} {...manager === undefined ? {} : { manager }} />}
      </Button>
    </Tooltip>
    <input hidden ref={input} type="file" accept={mediaTypes.join(',')} onChange={(event) => { void select(event) }} />
    {busy && <span role="status" className={css.meta}>{t('avatar.uploading')}</span>}
    {avatar !== undefined && <Button size="sm" disabled={disabled || busy} onClick={remove}>{t('avatar.remove')}</Button>}
    {error && <p role="alert" className={css.error}>{t('avatar.failed')}</p>}
  </div>
}
