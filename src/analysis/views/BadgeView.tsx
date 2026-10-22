// SPDX-License-Identifier: AGPL-3.0-only
export type BadgeTone = 'neutral' | 'up' | 'down' | 'warn'

/** 小牌子：状态、标签。颜色只是辅助，意思写在字里。 */
export function BadgeView({ text, tone = 'neutral' }: { text: string; tone?: BadgeTone }) {
  return <span className={`kc-an-badge is-${tone}`}>{text}</span>
}
