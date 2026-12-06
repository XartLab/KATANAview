// SPDX-License-Identifier: AGPL-3.0-only

// 明日验证的判定标记（#2755）：图形 + 字，不靠颜色区分。A 股是涨红跌绿，状态色的成功（绿）、危险（红）跟涨跌色同色相，
// 一屏里同时有涨跌数字时会读成「跌了 / 涨了」，所以对、错不用红绿：对是蓝（信息色）的 ✓，错是正文色的 ✕，
// 无法核对是琥珀色的 ?，待核是次要色的空心点。字（对 / 错 / 无法核对 / 待核）一直写在旁边。
// 读屏与测试按 role=img 的名字认它（同原来的状态灯）。

export type VerdictKind = 'hit' | 'miss' | 'void' | 'pending'

const GLYPHS: Record<VerdictKind, string> = { hit: '✓', miss: '✕', void: '?', pending: '' }

export function VerdictMark({ verdict, label }: { verdict: VerdictKind; label: string }) {
  return (
    <span className={`kc-verdict is-${verdict}`}>
      <span className="kc-verdict-icon" role="img" aria-label={label}>
        {GLYPHS[verdict]}
      </span>
      <span className="kc-verdict-label" aria-hidden="true">
        {label}
      </span>
    </span>
  )
}
