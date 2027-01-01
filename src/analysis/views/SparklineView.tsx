// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Sparkline } from '@katana-ui/react'
import { formatValue } from '../format'

/** 迷你线：一列数从旧到新，整宽铺开、上下按这列的高低。线色按头尾涨跌（涨绿跌红），没数据时只留标题与「—」。画法在 @katana-ui/react 的 Sparkline（#1884 提进去）。 */
export function SparklineView({ values, label }: { values: readonly number[]; label?: string }) {
  const { t } = useLingui()
  const first = values[0]
  const last = values[values.length - 1]
  const name = label ?? t`走势`
  const summary =
    values.length > 1
      ? t`${name}：${plural(values.length, { other: '# 个数' })}，从 ${formatValue(first, 'price').text} 到 ${formatValue(last, 'price').text}`
      : t`${name}：没有数据`
  return (
    <figure className="kc-an-chart">
      {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
      <Sparkline
        values={values}
        label={summary}
        className="kc-an-spark"
        emptyClassName="kc-an-chart-empty kc-an-spark-empty"
      />
    </figure>
  )
}
