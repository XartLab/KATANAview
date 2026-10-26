// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { formatChange, formatPrice } from '../kit/watchlist-model'

// 自选的「走势」列（#704）：每行一条最近 24 小时的小走势线，跟「24h 涨跌」列看的是同一段时间。
// 参照：TradingView 官方小组件里的 Mini chart（读 react-ts-tradingview-widgets 的 src/components 清单，2026-10-22，见对齐表 8.7）
// 与 OpenMarket 市场统计里的 Sparkline（openmarket.xyz/learn/core/terminal/market-stats，2026-10-08）：没有坐标轴、只看形状与涨跌色。
// TradingView 与 OpenMarket 的自选表里都没有这一列（2026-10-26 读 OpenMarket 自选文档的列清单，没有走势列），列宽、周期是我们定的。
// 数据：经本机服务的数据源取 15 分钟 K 线（96 根正好 24 小时），最后一点换成实时现价，跟价格列对得上；
// 取不到时不画、写原因（#442「取不到写原因」的约定），不拿别的数顶替。这里是纯逻辑，取数在 use-spark.ts，画在 SparkCell.tsx。

/** 一根柱多长、看多长：15 分钟 × 96 = 24 小时。 */
export const SPARK_INTERVAL = 'M15'
export const SPARK_INTERVAL_MS = 15 * 60_000
export const SPARK_SPAN_MS = 24 * 60 * 60_000
/** 向数据源多要几根：首尾两根可能只有一半在窗口里。 */
export const SPARK_LIMIT = SPARK_SPAN_MS / SPARK_INTERVAL_MS + 4

export type NoSpark =
  /** 这个品种所在的交易所没有已连接的数据源。 */
  | 'no-source'
  /** 数据源有，但最近 24 小时不到两根 K 线（新上市、数据源这段缺）。 */
  | 'no-data'
  /** 取 K 线出错（message 是数据源给的原因）。 */
  | 'failed'

export type Spark = { kind: 'ready'; closes: number[] } | { kind: 'none'; reason: NoSpark; message?: string }

/** 数据源给的 K 线 → 最近 24 小时（开盘时间在 (now − 24h, now] 里）的收盘价，从旧到新；不到两根是 no-data。 */
export function shapeSpark(bars: readonly Bar[], now: number): Spark {
  const closes = bars
    .filter((bar) => bar.time > now - SPARK_SPAN_MS && bar.time <= now && Number.isFinite(bar.close))
    .sort((a, b) => a.time - b.time)
    .map((bar) => bar.close)
  return closes.length >= 2 ? { kind: 'ready', closes } : { kind: 'none', reason: 'no-data' }
}

/** 画出来的那一列数：最后一根（还在走的那根）的收盘价换成实时现价，有的话。 */
export function sparkValues(closes: readonly number[], live: number | null): number[] {
  if (live === null || !Number.isFinite(live) || closes.length === 0) return [...closes]
  return [...closes.slice(0, -1), live]
}

export type SparkTone = 'up' | 'down' | 'flat'
export const sparkTone = (values: readonly number[]): SparkTone => {
  const first = values[0]
  const last = values[values.length - 1]
  return values.length < 2 || last === first ? 'flat' : last > first ? 'up' : 'down'
}

/** 缓存的 key：同一个数据源、同一个品种、同一根 15 分钟 K 线里只取一次；下一根开始时重取（取不到的也到那时再试）。 */
export const sparkKey = (sourceId: string, ref: string, now: number) =>
  `${sourceId}|${ref}|${Math.floor(now / SPARK_INTERVAL_MS)}`

/** 格子里写的短字与悬停、读屏的长句。还在取是 null。 */
export function sparkNote(spark: Spark | null): { short: string; long: string } {
  if (spark === null) return { short: '…', long: t`正在取最近 24 小时的走势` }
  if (spark.kind === 'ready') return { short: '', long: '' }
  switch (spark.reason) {
    case 'no-source':
      return { short: t`未连接`, long: t`这个品种的交易所没有连着的行情源，连上后显示最近 24 小时的走势` }
    case 'no-data':
      return { short: t`无数据`, long: t`数据源最近 24 小时不到两根 15 分钟 K 线，画不成走势` }
    case 'failed': {
      const message = spark.message ?? t`没有说原因`
      return { short: t`取不到`, long: t`取最近 24 小时的 K 线出错：${message}；下一根 15 分钟 K 线开始时再取` }
    }
  }
}

/** 画出来的走势给读屏的一句：从多少到多少、涨跌多少。 */
export function sparkSummary(values: readonly number[], precision: number | null): string {
  const first = values[0]
  const last = values[values.length - 1]
  const from = formatPrice(first, precision)
  const to = formatPrice(last, precision)
  const change = formatChange(first === 0 ? 0 : ((last - first) / first) * 100)
  return t`最近 24 小时走势：从 ${from} 到 ${to}，${change}`
}
