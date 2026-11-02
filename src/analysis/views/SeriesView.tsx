// SPDX-License-Identifier: AGPL-3.0-only
import { formatValue, type ValueFormat } from '../format'
import { type Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'

const W = 400
const H = 120
/** 最多画几条：再多就看不清了，也用完了系列色。 */
export const MAX_SERIES = 6

export type SeriesLine = { label: string; kind: 'line' | 'bar'; values: readonly (number | null)[] }

/**
 * 序列图（#443）：按时间画一条或几条同单位的线或柱，只有一个纵轴（不同单位分开画，不做双纵轴）。
 * 纵轴写最大、最小（跨 0 时画一条 0 线），横轴写头尾两点的字，下面是图例；颜色用系列色 token。
 */
export function SeriesView({
  label,
  labels,
  series,
  format = 'number',
  reason,
}: {
  label?: string
  /** 横轴每一点的字（日子或时刻，已按显示时区写好）。 */
  labels: readonly string[]
  series: readonly SeriesLine[]
  format?: ValueFormat
  reason?: string | Problem | null
}) {
  const numbers = series.flatMap((line) => line.values.filter((value): value is number => value !== null))
  const bars = series.filter((line) => line.kind === 'bar')
  const hasBars = bars.length > 0
  const lo = Math.min(...numbers, ...(hasBars ? [0] : []))
  const hi = Math.max(...numbers, ...(hasBars ? [0] : []))
  const span = hi - lo || 1
  const n = labels.length
  const y = (value: number) => H - ((value - lo) / span) * H
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * W : W / 2)
  const slot = W / Math.max(1, n)
  const zero = lo < 0 && hi > 0 ? y(0) : null
  if (n === 0 || numbers.length === 0)
    return (
      <figure className="kc-an-chart">
        {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
        <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : '—'}</p>
      </figure>
    )
  return (
    <figure className="kc-an-chart kc-an-series">
      {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
      <div className="kc-an-series-plot">
        <div className="kc-an-series-axis" aria-hidden="true">
          <span>{formatValue(hi, format, { signed: false }).text}</span>
          <span>{formatValue(lo, format, { signed: false }).text}</span>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
          {zero !== null && <line className="kc-an-series-zero" x1={0} x2={W} y1={zero} y2={zero} />}
          {series.map((line, s) => {
            const tone = `is-s${(s % MAX_SERIES) + 1}`
            if (line.kind === 'bar') {
              const index = bars.indexOf(line)
              const width = (slot * 0.7) / bars.length
              return (
                <g key={line.label} className={tone}>
                  {line.values.map((value, i) => {
                    if (value === null) return null
                    const top = Math.min(y(value), y(Math.max(lo, 0)))
                    const height = Math.abs(y(value) - y(Math.max(lo, 0)))
                    return (
                      <rect
                        key={i}
                        x={i * slot + slot * 0.15 + index * width}
                        y={top}
                        width={Math.max(0.5, width)}
                        height={height}
                      />
                    )
                  })}
                </g>
              )
            }
            const points = line.values
              .map((value, i) => (value === null ? null : `${x(i).toFixed(2)},${y(value).toFixed(2)}`))
              .filter(Boolean)
              .join(' ')
            return <polyline key={line.label} className={tone} points={points} />
          })}
        </svg>
        <span />
        <div className="kc-an-hist-axis" aria-hidden="true">
          <span>{labels[0]}</span>
          <span>{labels[n - 1]}</span>
        </div>
      </div>
      <ul className="kc-an-series-legend">
        {series.map((line, s) => (
          <li key={line.label} className={`is-s${(s % MAX_SERIES) + 1}`}>
            {line.label}
          </li>
        ))}
      </ul>
    </figure>
  )
}
