// SPDX-License-Identifier: AGPL-3.0-only
import { RuleInfo } from '../adapters/RuleInfo'

export type TextVariant = 'title' | 'body' | 'note'

/** 超过这么多字的 note 不摊在面板上，收进 ⓘ；短的是小标签、状态行，照样直接写。 */
const NOTE_INLINE_MAX = 40

/** 文字：title 是组件里一节的小标题，note 是说明与出处。 */
export function TextView({ text, variant = 'body' }: { text: string; variant?: TextVariant }) {
  if (variant === 'note' && text.length > NOTE_INLINE_MAX)
    return (
      // 仍带 is-note：看板格里这段改由格头的 ⓘ 出（board.css 藏掉这里的）。
      <div className="kc-an-text is-note is-long">
        <RuleInfo text={text} />
      </div>
    )
  const Tag = variant === 'title' ? 'h3' : 'p'
  return <Tag className={`kc-an-text is-${variant}`}>{text}</Tag>
}
