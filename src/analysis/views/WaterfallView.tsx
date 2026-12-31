// SPDX-License-Identifier: AGPL-3.0-only
import { formatValue, type ValueFormat } from '../format'
import type { WaterfallBar } from '../waterfall'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'

const W = 400
const H = 140

/**
 * 瀑布（#443）：从起点经若干加减到终点，每根柱子顶上写数值（起点、终点写总数，中间写加减）；加的用涨色、减的用跌色，
 * 起点终点中性色，相邻柱子间一条虚线接上。产品稿「对账与盈亏结构」的盈亏结构图用它。
 */
export function WaterfallView({
  label,
  bars,
  format = 'auto',
  reason,
}: {
  label?: string
  bars: readonly WaterfallBar[]
  format?: ValueFormat
  reason?: string | Problem | null
}) {
  if (bars.length === 0)
    return (
      <figure className="kc-an-chart">
        {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
        <p className="kc-an-table-reason">
          <ReasonText reason={reason} />
        </p>
      </figure>
    )
  const levels = bars.flatMap((bar) => [bar.from, bar.to])
  const lo = Math.min(0, ...levels)
  const hi = Math.max(0, ...levels)
  const span = hi - lo || 1
  const y = (value: number) => H - ((value - lo) / span) * H
  const slot = W / bars.length
  return (
    <figure className="kc-an-chart kc-an-waterfall">
      {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
      <div className="kc-an-waterfall-values" aria-hidden="true">
        {bars.map((bar, i) => {
          const value = bar.kind === 'total' ? bar.to : bar.to - bar.from
          const text = formatValue(value, format, { signed: bar.kind !== 'total' })
          return (
            <span key={i} className={`is-${bar.kind}`}>
              {text.text}
            </span>
          )
        })}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
        {bars.map((bar, i) => {
          const top = Math.min(y(bar.from), y(bar.to))
          const height = Math.max(1, Math.abs(y(bar.to) - y(bar.from)))
          const next = bars[i + 1]
          return (
            <g key={i} className={`is-${bar.kind}`}>
              <rect x={i * slot + slot * 0.15} y={top} width={slot * 0.7} height={height} />
              {next && (
                <line
                  className="kc-an-waterfall-link"
                  x1={i * slot + slot * 0.85}
                  x2={(i + 1) * slot + slot * 0.15}
                  y1={y(bar.to)}
                  y2={y(bar.to)}
                />
              )}
            </g>
          )
        })}
      </svg>
      <div className="kc-an-waterfall-labels" aria-hidden="true">
        {bars.map((bar, i) => (
          <span key={i}>{bar.label}</span>
        ))}
      </div>
    </figure>
  )
}
