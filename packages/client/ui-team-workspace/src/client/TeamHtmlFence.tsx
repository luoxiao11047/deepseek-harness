/** Preference-gated page previews for complete HTML documents in company messages. */
import { useCallback, useId, useMemo, useState, type ReactNode } from 'react'
import { Button, FenceCodeBlock, Modal, type MarkdownDelegateFenceInfo } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { NS } from './locales.ts'
import css from './TeamWorkspace.module.css'

type Props = PropsLocale<typeof NS> & Partial<Pick<PropsRenderFactories, 'renderFactorySlot'>> & {
  fence: MarkdownDelegateFenceInfo
  children: ReactNode
}

/**
 * Preview settled HTML documents and retain the original fence behind a disclosure.
 * @param props - fence content, existing source renderer and preference-gated HTML factory.
 * @returns a page with an expanded view, or the unchanged fence for examples and partial documents.
 */
export const TeamHtmlFence = ({ fence: { lang, code, streaming }, children, renderFactorySlot, t }: Props): ReactNode => {
  const documentId = useId()
  const [expanded, setExpanded] = useState<string>()
  const labels = useMemo(() => ({ copyLabel: t('copy'), copiedLabel: t('copied'), toolbarLabels: {
    codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap'),
  } }), [t])
  const open = useCallback(() => { setExpanded(code) }, [code])
  const close = useCallback(() => { setExpanded(undefined) }, [])
  if (renderFactorySlot === undefined || lang !== 'html' || streaming
    || !/^\s*(?:<!doctype\s+html[^>]*>\s*)?<html(?:\s[^>]*)?>[\s\S]*<\/html>\s*$/i.test(code)) return children
  const title = t('artifact.prototype')
  const preview = renderFactorySlot('document.html.inline', { html: code, title, documentId, interactive: true })
  if (preview === null) return children
  return <figure className={css.artifact} data-team-html-fence="">
    <figcaption className={css.sectionHead}>
      <span>{title}</span>
      <Button size="sm" variant="outline" onClick={open}>{t('artifact.expand')}</Button>
    </figcaption>
    <p className={css.meta}>{t('artifact.interactiveHint')}</p>
    <div className={css.artifactPreview}>{preview}</div>
    <details className={css.baseline}>
      <summary>{t('artifact.source')}</summary>
      <FenceCodeBlock lang={lang} code={code} streaming={streaming} labels={labels} />
    </details>
    {expanded === code && <Modal open title={title} closeLabel={t('close')} onClose={close}
      className={css.previewDialog ?? ''} contentClassName={css.previewDialogContent ?? ''}>
      {renderFactorySlot('document.html.inline', { html: code, title, documentId: `${documentId}-expanded`, interactive: true })}
    </Modal>}
  </figure>
}
