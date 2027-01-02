// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { renderMarkdown, type MarkdownLabels, type MarkdownMarkPiece } from '@katana-ui/react'
import { useMemo, type ReactNode } from 'react'
import { TextMark } from './TextMark'

/** 给 @katana-ui/react 的 Markdown 提供当前语言的图片占位文案（整句在渲染前转义）。 */
export const markdownLabels = (_locale?: string): MarkdownLabels => ({
  image: (alt) => (alt ? t`图片：${alt}` : t`图片`),
})

/** 按当前界面语言缓存稳定的 MarkdownLabels 引用，供 <Markdown labels={labels} /> 使用。 */
export function useMarkdownLabels(): MarkdownLabels {
  const { i18n } = useLingui()
  return useMemo(() => markdownLabels(i18n.locale), [i18n.locale])
}

/** 把 Markdown 写成 HTML 字符串，并应用当前语言包的图片占位文案。 */
export const renderLocalizedMarkdown = (text: string, slots = 0): string =>
  renderMarkdown(text, slots, markdownLabels())

/** 将 Markdown annotations 产出的单截标注渲染为带理由悬浮提示的 TextMark。 */
export const renderTextMarkPiece = (piece: MarkdownMarkPiece): ReactNode => (
  <TextMark label={piece.label} head={piece.head}>
    {piece.text}
  </TextMark>
)
