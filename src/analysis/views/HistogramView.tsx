// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { Bin } from '../calc'
import { formatValue, type ValueFormat } from '../format'

const W = 200
const H = 72
const GAP = 2

/**
 * 分布：等宽分组的柱，高按格里有几个。signed 时按格的中点上色（大于 0 绿、小于 0 红），并在 0 处画一条竖线：
 * 看收益分布偏哪边、尾巴多长。两头标出最小与最大值。
 */
export function HistogramView({
  bins,
  label,
  signed,
  format = 'number',
}: {
  bins: readonly Bin[]
  label?: string
  signed?: boolean
  format?: ValueFormat
}) {
  const { t } = useLingui()
  const total = bins.reduce((sum, bin) => sum + bin.count, 0)
  const most = Math.max(1, ...bins.map((bin) => bin.count))
  const lo = bins[0]?.from
  const hi = bins[bins.length - 1]?.to
  const width = W / Math.max(1, bins.length)
  const zero =
    signed && lo !== undefined && hi !== undefined && lo < 0 && hi > 0 && hi > lo ? ((0 - lo) / (hi - lo)) * W : null
  const name = label ?? t`分布`
  const summary = total
    ? t`${name}：${plural(total, { other: '# 个数' })}，分 ${bins.length} 格，从 ${formatValue(lo, format).text} 到 ${formatValue(hi, format).text}`
    : t`${name}：没有数据`
  return (
    <figure className="kc-an-chart">
      {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
      {total ? (
        <>
          <svg
            className="kc-an-hist"
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={summary}
          >
            {bins.map((bin, i) => {
              const h = (bin.count / most) * (H - 2)
              const mid = (bin.from + bin.to) / 2
              const tone = signed ? (mid > 0 ? 'up' : mid < 0 ? 'down' : 'flat') : 'flat'
              return (
                <rect
                  key={i}
                  className={`is-${tone}`}
                  x={i * width + GAP / 2}
                  y={H - h}
                  width={Math.max(0.5, width - GAP)}
                  height={h}
                />
              )
            })}
            {zero !== null && <line className="kc-an-hist-zero" x1={zero} x2={zero} y1={0} y2={H} />}
          </svg>
          <div className="kc-an-hist-axis">
            <span>{formatValue(lo, format, { signed: false }).text}</span>
            <span>{formatValue(hi, format, { signed: false }).text}</span>
          </div>
        </>
      ) : (
        <span className="kc-an-chart-empty kc-an-hist-empty" role="img" aria-label={summary}>
          —
        </span>
      )}
    </figure>
  )
}
