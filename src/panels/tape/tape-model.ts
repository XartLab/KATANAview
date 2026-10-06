import type { Trade } from '@katanaview/chart'

// 逐笔成交带（Tape）的模型：照 OpenMarket 的 Tape（2026-10-07 读自其用户指南）。
// - 价格按方向上色、数量可换美元、时间到秒；最左边的强度条看来单的强度与频率。
// - 方向筛选（全部 / 买 / 卖）、最小金额、「鲸鱼 $200k+」预设；大单「相对最近平均」加粗。

/** 最多留多少笔（最新的在前）。 */
export const MAX_TRADES = 2000
/** 「最近」按多少笔算：强度条的最大值、加粗的平均都用这一段。 */
export const RECENT = 500
/** 大单：金额到最近平均的几倍就加粗。OpenMarket 只说「相对最近平均」，没给倍数。 */
export const LARGE_MULTIPLE = 5
/** 速率按最近几秒算。 */
export const RATE_WINDOW_MS = 10_000

export type TapeSide = 'all' | 'buy' | 'sell'
export type TapeUnits = 'base' | 'usd'

/** 金额（美元）：数量 × 价格。 */
export const notional = (trade: Trade) => trade.amount * trade.price

/**
 * 把新成交并进已有的列表：按 id 去重，按时间倒序（最新的在前），最多 MAX_TRADES 笔。
 * 新来的和已有的都按时间排好序时，只做一次归并。
 */
export function mergeTrades(current: readonly Trade[], incoming: readonly Trade[]): Trade[] {
  if (incoming.length === 0) return current as Trade[]
  const seen = new Set(current.map((trade) => trade.id))
  const fresh = incoming.filter((trade) => !seen.has(trade.id)).sort((a, b) => b.time - a.time)
  const out: Trade[] = []
  let i = 0
  let j = 0
  while (out.length < MAX_TRADES && (i < fresh.length || j < current.length)) {
    if (j >= current.length || (i < fresh.length && fresh[i].time >= current[j].time)) out.push(fresh[i++])
    else out.push(current[j++])
  }
  return out
}

export type TapeFilter = { side: TapeSide; minNotional: number }

export function filterTrades(trades: readonly Trade[], { side, minNotional }: TapeFilter): Trade[] {
  return trades.filter((trade) => (side === 'all' || trade.side === side) && notional(trade) >= minNotional)
}

/** 最近 RECENT 笔（不筛选）的平均金额与最大金额：加粗与强度条都按全部成交的「最近」算，不随筛选变。 */
export function recentStats(trades: readonly Trade[]): { average: number; max: number } {
  const recent = trades.slice(0, RECENT)
  if (recent.length === 0) return { average: 0, max: 0 }
  let sum = 0
  let max = 0
  for (const trade of recent) {
    const value = notional(trade)
    sum += value
    max = Math.max(max, value)
  }
  return { average: sum / recent.length, max }
}

export const isLarge = (trade: Trade, average: number) => average > 0 && notional(trade) >= LARGE_MULTIPLE * average

/** 每秒几笔：最近 RATE_WINDOW_MS 毫秒里的笔数。 */
export function tradeRate(trades: readonly Trade[], now: number): number {
  let count = 0
  for (const trade of trades) {
    if (trade.time <= now - RATE_WINDOW_MS) break
    count += 1
  }
  return count / (RATE_WINDOW_MS / 1000)
}

const pad = (value: number) => String(value).padStart(2, '0')

/** 本地时间 HH:MM:SS。 */
export function formatTime(time: number): string {
  const date = new Date(time)
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 数量：币按大小留小数；美元用 K / M。 */
export function formatSize(trade: Trade, units: TapeUnits): string {
  if (units === 'usd') {
    const value = notional(trade)
    if (value >= 1e6) return `$${(value / 1e6).toFixed(2)}M`
    if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`
    return `$${value.toFixed(0)}`
  }
  const value = trade.amount
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`
  if (value >= 1e4) return `${(value / 1e3).toFixed(1)}K`
  if (value >= 100) return value.toFixed(0)
  if (value >= 1) return value.toFixed(2)
  return value.toPrecision(3)
}
