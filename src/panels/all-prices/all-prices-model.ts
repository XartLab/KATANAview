// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceVolume, Trade } from '@katanaview/chart'
import { msg } from '@lingui/core/macro'
import { zonedWallToTime } from '@katanaview/chart'
import { bucketEnd, bucketStart, type BucketRule } from '@katanaview/market/resample'
import { displayZone } from '../../time/current'
import type { DisplayZone } from '../../time/zone'
import type { Text } from '../../i18n/text'

// 所有价格（ATAS All Prices，2026-10-08 读自 help.atas.net 与 atas.net/blog/all-prices-module）的模型：
// 一段时间里每个价位（按档位合并）成交了多少、几笔、主动卖（Bid）与主动买（Ask）各多少、Delta = Ask − Bid。
// 历史那一段由数据源按价位汇总好（getVolumeAtPrice），时段包含现在时，实时成交接着往上加。

export type PricePeriod = 'today' | 'week' | 'month' | 'yesterday' | 'lastWeek' | 'lastMonth' | 'custom'

/** 照 ATAS 的时段：当前与上一个日、周、月，加自定义起止。 */
export const PERIODS: readonly (readonly [PricePeriod, Text])[] = [
  ['today', msg`今天`],
  ['week', msg`本周`],
  ['month', msg`本月`],
  ['yesterday', msg`昨天`],
  ['lastWeek', msg`上周`],
  ['lastMonth', msg`上月`],
  ['custom', msg`自定义`],
]

/** 时段：成交时间在 [start, end] 里的（毫秒，end 含）；live 表示包含现在，新成交要实时加进来。 */
export type PeriodRange = { start: number; end: number; live: boolean }

/**
 * 日、周、月的界跟 K 线的周期一样（@katanaview/market 的桶：日界 UTC 0 点，周从周一开始，月按 UTC 日历），
 * 「今天」才跟日线对得上（#34 决定 1）。加密市场的日线从 UTC 0 点开始（北京时间 8 点）。
 */
const RULES: Record<Exclude<PricePeriod, 'custom'>, { rule: BucketRule; back: boolean }> = {
  today: { rule: { kind: 'days', size: 1 }, back: false },
  week: { rule: { kind: 'weeks', size: 1 }, back: false },
  month: { rule: { kind: 'months', size: 1 }, back: false },
  yesterday: { rule: { kind: 'days', size: 1 }, back: true },
  lastWeek: { rule: { kind: 'weeks', size: 1 }, back: true },
  lastMonth: { rule: { kind: 'months', size: 1 }, back: true },
}

const MINUTE_TEXT = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/

/** 「2026-10-08」或「2026-10-08 13:05」按 zone（默认全局显示时区）换成毫秒；写错、日期不存在返回 null。 */
export function parseMinute(text: string, zone: DisplayZone = displayZone()): number | null {
  const match = MINUTE_TEXT.exec(text.trim())
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1).map((part) => Number(part ?? 0))
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day || hour > 23 || minute > 59) return null
  return zonedWallToTime({ year, month: month - 1, day, hour, minute }, zone)
}

/**
 * 时段换成时间范围。自定义：起止按显示时区写到分钟，止那一刻不含；止留空是到现在（实时加）；写错或起不早于止返回 null。
 * 日、周、月的界仍跟 K 线日线一样落在 UTC（按交易所日历切日是 #193 的下一步）。
 */
export function periodRange(
  period: PricePeriod,
  now: number,
  custom: { start: string; end: string },
  zone: DisplayZone = displayZone(),
): PeriodRange | null {
  if (period === 'custom') {
    const start = parseMinute(custom.start, zone)
    if (start === null) return null
    if (custom.end.trim() === '') return { start, end: Infinity, live: true }
    const stop = parseMinute(custom.end, zone)
    if (stop === null || stop <= start) return null
    return { start, end: stop - 1, live: stop > now }
  }
  const { rule, back } = RULES[period]
  const current = bucketStart(now, rule)
  const start = back ? bucketStart(current - 1, rule) : current
  return { start, end: bucketEnd(start, rule) - 1, live: !back }
}

/** 一个档位。bucket 是档位序号（价格 = bucket × 档位，是档位的下沿）。Bid 是主动卖的量，Ask 是主动买的量。 */
export type PriceRow = {
  bucket: number
  price: number
  volume: number
  trades: number
  bid: number
  ask: number
  delta: number
}

/** 档位序号 → 累计（delta、price 在出表时算）。 */
export type PriceTally = Map<number, Omit<PriceRow, 'price' | 'delta'>>

/** 数据源的汇总（价格是档位下沿）换成表。tick 是最小价位，step 是一档几个最小价位。 */
export function tallyFrom(rows: readonly PriceVolume[], tick: number, step: number): PriceTally {
  const tally: PriceTally = new Map()
  for (const item of rows) {
    const bucket = Math.round(item.price / tick / step)
    tally.set(bucket, { bucket, volume: item.volume, trades: item.trades, bid: item.sellVolume, ask: item.buyVolume })
  }
  return tally
}

/**
 * 把成交时间在 (after, until] 里的逐笔加进表：先换成最小价位的整数，再按档位往下归（跟数据源一样，档位是 [下沿, 下沿 + 档位)）。
 * 方向不明的只进成交量与笔数。有加进去的返回 true。
 */
export function addTrades(
  tally: PriceTally,
  trades: readonly Trade[],
  tick: number,
  step: number,
  after: number,
  until: number,
): boolean {
  let added = false
  for (const trade of trades) {
    if (trade.time <= after || trade.time > until) continue
    const bucket = Math.floor(Math.round(trade.price / tick) / step)
    let entry = tally.get(bucket)
    if (!entry) tally.set(bucket, (entry = { bucket, volume: 0, trades: 0, bid: 0, ask: 0 }))
    entry.volume += trade.amount
    entry.trades += 1
    if (trade.side === 'buy') entry.ask += trade.amount
    else if (trade.side === 'sell') entry.bid += trade.amount
    added = true
  }
  return added
}

/** 相对误差在这以内的差当作 0：0.1 + 0.2 对 0.3 这种加出来的浮点尾巴，不算谁多谁少。 */
const SAME = 1e-9

/** Delta = Ask − Bid；两边其实一样多、只差浮点尾巴时是 0（不然会写成 -5.55e-17，还被当成负的最大标红）。 */
export function deltaOf(bid: number, ask: number): number {
  const delta = ask - bid
  return Math.abs(delta) <= SAME * Math.max(bid, ask) ? 0 : delta
}

/** 出表：补上价格与 Delta，按价格从低到高。价格按最小价位的整数算，不带浮点尾巴。 */
export function priceRows(tally: PriceTally, tick: number, step: number): PriceRow[] {
  const factor = Math.round(1 / tick)
  return [...tally.values()]
    .sort((a, b) => a.bucket - b.bucket)
    .map((entry) => ({ ...entry, price: (entry.bucket * step) / factor, delta: deltaOf(entry.bid, entry.ask) }))
}

export type SortKey = 'price' | 'volume' | 'trades' | 'bid' | 'ask' | 'delta'
export type SortOrder = { key: SortKey; descending: boolean }
export const SORT_KEYS: readonly SortKey[] = ['price', 'volume', 'trades', 'bid', 'ask', 'delta']

/** 按一列排；同值的按价格从高到低（不跟着反），翻转排序时同值的行不乱跳。 */
export function sortRows(rows: readonly PriceRow[], { key, descending }: SortOrder): PriceRow[] {
  const sign = descending ? -1 : 1
  return [...rows].sort((a, b) => (a[key] - b[key]) * sign || b.price - a.price)
}

/** 点列头：同一列反过来；换一列从大到小（ATAS 的例子按 Delta 排，看最大的那几档）。 */
export const nextSort = (current: SortOrder, key: SortKey): SortOrder =>
  current.key === key ? { key, descending: !current.descending } : { key, descending: true }

/** 要高亮的值（照 ATAS）：成交量、笔数各自的最大值；Delta 正的最大、负的最大。没有就是 null。 */
export type Highlights = {
  volume: number | null
  trades: number | null
  maxDelta: number | null
  minDelta: number | null
}

export function highlights(rows: readonly PriceRow[]): Highlights {
  if (rows.length === 0) return { volume: null, trades: null, maxDelta: null, minDelta: null }
  let volume = -Infinity
  let trades = -Infinity
  let maxDelta = 0
  let minDelta = 0
  for (const item of rows) {
    volume = Math.max(volume, item.volume)
    trades = Math.max(trades, item.trades)
    maxDelta = Math.max(maxDelta, item.delta)
    minDelta = Math.min(minDelta, item.delta)
  }
  return { volume, trades, maxDelta: maxDelta > 0 ? maxDelta : null, minDelta: minDelta < 0 ? minDelta : null }
}

/** 累加出来的数去掉浮点尾巴（0.30000000000000004 → 0.3）。 */
const clean = (value: number) => String(Number(value.toPrecision(12)))

/** 导出 CSV：列按给的顺序与表头，行按给的顺序；价格按小数位。换行用 CRLF（RFC 4180）。 */
export function pricesCsv(
  rows: readonly PriceRow[],
  columns: readonly (readonly [SortKey, string])[],
  decimals: number,
): string {
  const lines = [columns.map(([, label]) => label).join(',')]
  for (const item of rows)
    lines.push(columns.map(([key]) => (key === 'price' ? item.price.toFixed(decimals) : clean(item[key]))).join(','))
  return `${lines.join('\r\n')}\r\n`
}
