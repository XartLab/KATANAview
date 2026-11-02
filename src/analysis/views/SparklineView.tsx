// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { formatValue } from '../format'

const W = 200
const H = 36

/** 迷你线：一列数从旧到新，整宽铺开、上下按这列的高低。线色按头尾涨跌（涨绿跌红），没数据时只留标题与「—」。 */
export function SparklineView({ values, label }: { values: readonly number[]; label?: string }) {
  const { t } = useLingui()
  const first = values[0]
  const last = values[values.length - 1]
  const name = label ?? t`走势`
  const summary =
    values.length > 1
      ? t`${name}：${plural(values.length, { other: '# 个数' })}，从 ${formatValue(first, 'price').text} 到 ${formatValue(last, 'price').text}`
      : t`${name}：没有数据`
  let points = ''
  if (values.length > 1) {
    const lo = Math.min(...values)
    const hi = Math.max(...values)
    const span = hi - lo || 1
    points = values
      .map(
        (value, i) =>
          `${((i / (values.length - 1)) * W).toFixed(2)},${(H - 2 - ((value - lo) / span) * (H - 4)).toFixed(2)}`,
      )
      .join(' ')
  }
  const tone = values.length > 1 ? (last > first ? 'up' : last < first ? 'down' : 'flat') : 'flat'
  return (
    <figure className="kc-an-chart">
      {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
      {points ? (
        <svg
          className={`kc-an-spark is-${tone}`}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={summary}
        >
          <polyline points={points} />
        </svg>
      ) : (
        <span className="kc-an-chart-empty" role="img" aria-label={summary}>
          —
        </span>
      )}
    </figure>
  )
}
