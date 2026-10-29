// SPDX-License-Identifier: AGPL-3.0-only
export type BadgeTone = 'neutral' | 'up' | 'down' | 'warn'

/** 小牌子：状态、标签。颜色只是辅助，意思写在字里。文字是空的就不画（条件出现的提示，如仓位计算器的杠杆警示）。 */
export function BadgeView({ text, tone = 'neutral' }: { text: string; tone?: BadgeTone }) {
  if (!text) return null
  return <span className={`kc-an-badge is-${tone}`}>{text}</span>
}
