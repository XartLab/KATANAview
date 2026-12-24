// SPDX-License-Identifier: AGPL-3.0-only
import type { Adjust } from '@katanaview/chart'
import { latestFactor, type AdjustFactor } from '@katanaview/market/adjust'
import { useEffect, useState } from 'react'
import { serviceSources } from '../../../connections/sources/service-sources'

// 复权标注：图上复权时写当前方式与最近一次因子的日期；回测报告写价格口径也用它（#3039，所以放在 kit，图表与回测两个面板共用）。因子跟图表同一个数据源取（cn.adjustFactors），
// 数据源没有这个数据集或取不到时不写日期（null），不猜。只在复权开着时取，一个品种取一次。

/** 最近一次因子：ready 带生效日（UTC 0 点，跟日线时间同一个约定；没有除权是 null）；unknown 是取不到。 */
export type FactorDate = { state: 'loading' } | { state: 'unknown' } | { state: 'ready'; time: number | null }

/** 数据集的行 → 因子（行是线上来的表，字段按 cn.adjustFactors 的定义）。 */
const factorsOfRows = (rows: readonly Record<string, unknown>[]): AdjustFactor[] =>
  rows
    .map((row) => ({ time: Number(row.date), factor: Number(row.factor) }))
    .filter((item) => Number.isFinite(item.time) && item.factor > 0)
    .sort((a, b) => a.time - b.time)

type Loaded = { key: string; date: FactorDate }

export function useFactorDate(symbol: string | null, source: string | null, adjust: Adjust): FactorDate {
  const query = source ? serviceSources.query(source) : null
  const key = `${source}|${symbol}`
  const wanted = adjust !== 'none' && symbol !== null && query !== null
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    if (!wanted || !query || symbol === null) return
    const controller = new AbortController()
    query('cn.adjustFactors', { symbol }, controller.signal).then(
      (table) => {
        if (controller.signal.aborted) return
        const latest = latestFactor(factorsOfRows(table.rows))
        setLoaded({ key, date: { state: 'ready', time: latest?.time ?? null } })
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ key, date: { state: 'unknown' } })
      },
    )
    return () => controller.abort()
  }, [wanted, query, symbol, key])
  if (!wanted) return { state: 'unknown' }
  return loaded?.key === key ? loaded.date : { state: 'loading' }
}
