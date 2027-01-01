// SPDX-License-Identifier: AGPL-3.0-only
import { Info, TrendingDown, TrendingUp } from 'lucide-react'
import { compactParts, formatCompact } from '@katana-ui/react/quant'

// 统计面板（成交量统计、流动性统计）的头部。照 OpenMarket 的 Volume Stats、Liquidity Stats 截图（2026-10-08 读自其用户指南）：
// 左上一行小字标题（带说明），下面大字读数（单位写淡），再下面涨跌的百分比牌子；右上两个小标题各带一个读数（买绿卖红）。
// 指针在图上时，标题换成那一格的时刻，读数换成那一格的。

export type StatsSide = { label: string; value: number | null; tone: 'up' | 'down' }

type Props = {
  label: string
  hint: string
  value: number | null
  /** 百分比；没得比时是 null，不显示牌子。 */
  change: number | null
  sides: readonly StatsSide[]
}

export function StatsHeader({ label, hint, value, change, sides }: Props) {
  const parts = value === null ? null : compactParts(value)
  return (
    <div className="kc-stats-head">
      <div className="kc-stats-main">
        <span className="kc-stats-label">
          {label}
          <span className="kc-stats-hint" title={hint} aria-label={hint} role="img">
            <Info aria-hidden="true" />
          </span>
        </span>
        <span className="kc-stats-value">
          {parts ? (
            <>
              {parts.number}
              <span className="kc-stats-suffix">{parts.suffix}</span>
            </>
          ) : (
            '—'
          )}
        </span>
        {/* 数还没到：先把涨跌那一块的地方占住，到了不把下面的图往下推。 */}
        {value === null && change === null && (
          <span className="kc-stats-change" style={{ visibility: 'hidden' }} aria-hidden="true">
            0%
          </span>
        )}
        {change !== null && (
          <span className={`kc-stats-change ${change < 0 ? 'is-down' : 'is-up'}`}>
            {change < 0 ? <TrendingDown aria-hidden="true" /> : <TrendingUp aria-hidden="true" />}
            <span>
              {change < 0 ? '−' : '+'}
              {Math.abs(change).toFixed(1)}%
            </span>
          </span>
        )}
      </div>
      <dl className="kc-stats-sides">
        {sides.map((side) => (
          <div key={side.label} className="kc-stats-side">
            <dt>{side.label}</dt>
            <dd className={`is-${side.tone}`}>{side.value === null ? '—' : formatCompact(side.value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
