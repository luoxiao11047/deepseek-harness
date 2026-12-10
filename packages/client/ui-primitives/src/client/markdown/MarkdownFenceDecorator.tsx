/** Local fence presentation over the inherited Markdown navigation and renderer. */
import { createContext, useContext, type ReactNode } from 'react'
import type { MarkdownDelegateFenceInfo } from './MarkdownDelegate.tsx'

/**
 * Present a fence with the original renderer's content available as a fallback.
 * @param fence - Language, complete or streaming source and metadata.
 * @param content - Existing plugin output or the built-in code/math block.
 * @returns The local presentation, retained original content or no visible block.
 */
export type MarkdownFenceDecoration = (fence: MarkdownDelegateFenceInfo, content: ReactNode) => ReactNode

/** Props for a document-local fence presentation scope. */
export interface MarkdownFenceDecoratorProps {
  readonly decorate: MarkdownFenceDecoration
  readonly children: ReactNode
}

const FenceDecorationContext = createContext<MarkdownFenceDecoration | undefined>(undefined)

/**
 * Decorate fences without replacing inherited links, images or fence renderers.
 * @param props - Local presentation and the documents it contains; the nearest scope wins.
 * @returns The original child tree with document-local fence presentation.
 */
export const MarkdownFenceDecorator = ({ decorate, children }: MarkdownFenceDecoratorProps): ReactNode =>
  <FenceDecorationContext.Provider value={decorate}>{children}</FenceDecorationContext.Provider>

/**
 * Read the nearest fence presentation for an already rendered code block.
 * @returns Local decoration, or absence when Markdown keeps its original rendering.
 */
export const useMarkdownFenceDecoration = (): MarkdownFenceDecoration | undefined => useContext(FenceDecorationContext)
