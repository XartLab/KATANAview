// SPDX-License-Identifier: AGPL-3.0-only
export type TextVariant = 'title' | 'body' | 'note'

/** 文字：title 是组件里一节的小标题，note 是说明与出处。 */
export function TextView({ text, variant = 'body' }: { text: string; variant?: TextVariant }) {
  const Tag = variant === 'title' ? 'h3' : 'p'
  return <Tag className={`kc-an-text is-${variant}`}>{text}</Tag>
}
