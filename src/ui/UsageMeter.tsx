// SPDX-License-Identifier: AGPL-3.0-only

// 用量条（#2778，第一处用在「连接 › MCP 令牌」每行的近一分钟用量）：点阵纹理条，同风险看板的使用度条（risk-board.css 的 .kc-rb-meter）的画法。
// 底是一排淡点，填充用同样的点罩住；填充用主题的强调色（token），到 80% 变琥珀（同设计卡 LossLimits 的「< 80% 系列色，80–100% 琥珀」）；
// 有被拒的（超限）右端多一截警示斜纹。不用涨跌的红绿：这里说的是额度，不是行情。
// 文字和 role=meter 同时给，颜色之外也读得出。通用件，该搬到 KatanaUI（PR 正文「应搬到 KatanaUI 的件」）。

/** 到多少算「接近上限」：同 LossLimits 设计卡与风险看板的预警线（80%）。 */
export const NEAR_RATIO = 0.8

export type UsageTone = 'normal' | 'near' | 'over'

/** 条的状态：有被拒的是 over，用到 80% 以上是 near，其余 normal。 */
export const usageTone = (value: number, max: number, over = false): UsageTone =>
  over ? 'over' : max > 0 && value / max >= NEAR_RATIO ? 'near' : 'normal'

export function UsageMeter({
  value,
  max,
  label,
  valueText,
  tone,
}: {
  value: number
  max: number
  label: string
  valueText: string
  tone: UsageTone
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  return (
    <span
      className={`k-usage-meter is-${tone}`}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      aria-valuetext={valueText}
    >
      <span className="k-usage-fill" style={{ width: `${ratio * 100}%` }} />
      <span className="k-usage-near" aria-hidden="true" />
    </span>
  )
}
