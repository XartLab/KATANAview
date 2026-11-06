import { Info, TrendingDown, TrendingUp } from 'lucide-react'

// 统计面板的头部。照 OpenMarket 的 Volume Stats、Liquidity Stats 截图（2026-10-08 读自其用户指南）：
// 左上一行小字标题（带说明），下面大字读数（单位写淡），再下面涨跌的百分比牌子；右上两个小标题各带一个读数（买绿卖红）。
// 只吃已经算好、格式化好的值：不知道数量怎么压缩、单位怎么选，也不知道面板。
// 指针在图上时，调用方把标题与读数换成那一格的。

/** 已格式化的大读数：数值与单位分开，单位用淡色。 */
export type StatsValue = { number: string; suffix: string } | null

export type StatsSide = { label: string; value: string | null; tone: 'up' | 'down' }

type Props = {
  label: string
  hint: string
  value: StatsValue
  /** 百分比；没得比时是 null，不显示牌子。 */
  change: number | null
  sides: readonly StatsSide[]
}

export function StatsHeader({ label, hint, value, change, sides }: Props) {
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
          {value ? (
            <>
              {value.number}
              <span className="kc-stats-suffix">{value.suffix}</span>
            </>
          ) : (
            '—'
          )}
        </span>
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
            <dd className={`is-${side.tone}`}>{side.value ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
