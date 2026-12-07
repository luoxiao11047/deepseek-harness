/** In-memory HTML preview for inline and expanded artifact views. */
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { LoadingIndicator } from '../LoadingIndicator.tsx'
import { createBasicHtmlDocument } from './basic-document.ts'
import { createHtmlDocument } from './bootstrap.ts'
import css from './HtmlBody.module.css'

type InlineProps = FactoryComponentPropsOf<'document.html.inline'>
type FrameProps = Pick<InlineProps, 'title' | 't'> & { data: Uint8Array<ArrayBuffer> }
type FrameState = { data: Uint8Array<ArrayBuffer>; url: string | undefined }

/**
 * Own the Blob for one complete supplied document, with no related-file reader.
 * @param props - HTML bytes, accessible title and localized status text.
 * @returns a new opaque browsing context for each content replacement.
 */
const InteractiveFrame = ({ data, title, t }: FrameProps): ReactNode => {
  const [frame, setFrame] = useState<FrameState>()
  useEffect(() => {
    let url: string | undefined
    try {
      const html = createHtmlDocument({ data, assets: [] })
      url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
      setFrame({ data, url })
    } catch {
      setFrame({ data, url: undefined })
    }
    return () => { if (url !== undefined) URL.revokeObjectURL(url) }
  }, [data])
  if (frame?.data !== data) return <LoadingIndicator label={t('loading')} />
  if (frame.url === undefined) return <p className={css.status} role="alert">{t('failed')}</p>
  return <iframe key={frame.url} className={css.frame} src={frame.url} sandbox="allow-scripts" title={title} data-html-preview />
}

/**
 * Display sanitized HTML in a context that cannot run scripts.
 * @param props - complete HTML bytes and accessible title.
 * @returns a replacement frame whenever the document content changes.
 */
const StaticFrame = ({ data, title }: FrameProps): ReactNode => {
  const html = useMemo(() => createBasicHtmlDocument(data), [data])
  return <iframe className={css.frame} srcDoc={html} sandbox="" title={title} data-html-preview />
}

/**
 * Render supplied HTML without acquiring file access.
 * @param props - HTML content, document identity, accepted preview preference and locale.
 * @returns an isolated HTML preview.
 */
export const HtmlInline = ({ html, title, documentId, interactive = false, useInteractivePreview, t }: InlineProps): ReactNode => {
  const accepted = useInteractivePreview(value => value)
  const data = useMemo(() => new TextEncoder().encode(html), [html])
  return <div key={documentId} className={css.inline}>
    {interactive && !accepted && <p className={css.status} role="status">{t('static')}</p>}
    {interactive && accepted
      ? <InteractiveFrame data={data} title={title} t={t} />
      : <StaticFrame key={html} data={data} title={title} t={t} />}
  </div>
}
