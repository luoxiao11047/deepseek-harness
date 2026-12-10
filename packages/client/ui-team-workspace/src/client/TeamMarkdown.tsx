/** Company message Markdown with local preference-gated HTML document previews. */
import { useCallback, useMemo, type ReactNode } from 'react'
import { MarkdownFenceDecorator, MarkdownText, type MarkdownDelegateFenceInfo } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { TeamHtmlFence } from './TeamHtmlFence.tsx'
import type { NS } from './locales.ts'

type Props = PropsLocale<typeof NS> & Partial<Pick<PropsRenderFactories, 'renderFactorySlot'>> & { text: string }

/**
 * Keep company Markdown navigation and language renderers while adding page previews.
 * @param props - company-authored text, locale and the optional preference-gated HTML renderer.
 * @returns the complete Markdown document with previewable HTML fences.
 */
export const TeamMarkdown = ({ text, t, renderFactorySlot }: Props): ReactNode => {
  const labels = useMemo(() => ({
    code: { copyLabel: t('copy'), copiedLabel: t('copied'), toolbarLabels: {
      codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap'),
    } },
    footnotes: t('markdown.footnotes'),
  }), [t])
  const decorate = useCallback((fence: MarkdownDelegateFenceInfo, content: ReactNode) => {
    if (fence.lang !== 'html') return content
    return <TeamHtmlFence fence={fence} t={t} {...renderFactorySlot === undefined ? {} : { renderFactorySlot }}>
      {content}
    </TeamHtmlFence>
  }, [renderFactorySlot, t])
  return <MarkdownFenceDecorator decorate={decorate}><MarkdownText text={text} labels={labels} variant="compact" /></MarkdownFenceDecorator>
}
