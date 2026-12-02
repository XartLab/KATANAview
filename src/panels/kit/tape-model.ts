// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote, Trade } from '@katanaview/chart'
import { AUTO_SIZE, formatQuantity, type QuantityUnits, type SizeFormat } from '@katana-ui/react/quant/format'

// 逐笔成交带（Tape）的模型：照 OpenMarket 的 Tape（2026-10-07 读自其用户指南），第二批照 ATAS Smart Tape（#36，
// 2026-10-08 读自 help.atas.net 的 Smart Tape 说明与 docs.atas.net 的 CumulativeTrade）。
// - 价格按方向上色、数量可换美元、时间到秒；最左边的强度条看来单的强度与频率。
// - 方向筛选（全部 / 买 / 卖）、最小金额、「鲸鱼 $200k+」预设；大单「相对最近平均」加粗。
// - 拿成交前的买一卖一比：打在价差里的、高于卖一低于买一的（扫穿）另上色。
// - 累计成交（ATAS 的 Show Cumulative Ticks）：同一毫秒、同一方向、连续的几笔合成一笔（#36 决定 2；ATAS 的算法不公开），
//   记首价、末价、量、笔数（照 CumulativeTrade）；表里写末价，就是这一单打到哪儿。
// - +/-：跟上一行比价格，连续涨（跌）第几笔；价格不变时沿用上一笔的（照 uptick / downtick 的通常算法）。

/** 最多留多少笔（最新的在前）。 */
export const MAX_TRADES = 2000
/** 「最近」按多少笔算：强度条的最大值、加粗的平均都用这一段。 */
export const RECENT = 500
/** 大单：金额到最近平均的几倍就加粗。OpenMarket 只说「相对最近平均」，没给倍数。 */
export const LARGE_MULTIPLE = 5
/** 速率默认按最近几秒算。 */
export const RATE_WINDOW_MS = 10_000

export type TapeSide = 'all' | 'buy' | 'sell'

/**
 * 把新成交并进已有的列表：按 id 去重，按时间倒序（最新的在前），最多 MAX_TRADES 笔。
 * 进来的一批按时间升序（数据源都这么给）；同一毫秒的几笔也按撮合顺序倒过来，最后撮合的在前。
 */
export function mergeTrades(current: readonly Trade[], incoming: readonly Trade[]): Trade[] {
  if (incoming.length === 0) return current as Trade[]
  const seen = new Set(current.map((trade) => trade.id))
  // 新来的这批里自己也可能重复（先订再拉时，订阅先到的几笔也在历史里），一并去掉。
  const fresh = incoming
    .filter((trade) => !seen.has(trade.id) && (seen.add(trade.id), true))
    .reverse()
    .sort((a, b) => b.time - a.time)
  const out: Trade[] = []
  let i = 0
  let j = 0
  while (out.length < MAX_TRADES && (i < fresh.length || j < current.length)) {
    if (j >= current.length || (i < fresh.length && fresh[i].time >= current[j].time)) out.push(fresh[i++])
    else out.push(current[j++])
  }
  return out
}

/** 相对成交前的买一卖一：打在买一卖一上、价差里、价差外（扫穿）；没有报价、盘口锁住交叉是 null。 */
export type Placement = 'at' | 'between' | 'outside' | null

export function placementOf(price: number, quote: Quote | undefined): Placement {
  if (!quote || quote.bid >= quote.ask) return null
  if (price > quote.ask || price < quote.bid) return 'outside'
  if (price > quote.bid && price < quote.ask) return 'between'
  return 'at'
}

const RANK: Record<Exclude<Placement, null>, number> = { at: 0, between: 1, outside: 2 }

/** 表里的一行：一笔成交，或累计时合成的一笔。price 是末价。 */
export type TapeRow = {
  id: string
  time: number
  side: Trade['side']
  price: number
  firstPrice: number
  amount: number
  /** 金额（美元）：每一笔的 数量 × 价格 加起来。 */
  notional: number
  /** 几笔合成的。 */
  prints: number
  /** 第一笔成交前、最后一笔成交后的买一卖一。 */
  before?: Quote
  after?: Quote
  /** 合成的几笔里最「远」的那种（价差外 > 价差里 > 买一卖一上）。 */
  placement: Placement
  /** 连续涨（正）、跌（负）第几笔；0 是还不知道（表里最早那一笔之前没数）。 */
  tick: number
}

/**
 * 成交（最新的在前）→ 表里的行（最新的在前）。merge 为 true 时同一毫秒、同一方向、连续的几笔合成一笔；方向不明的不合。
 * 给了 orders 时，每一笔的 id → 它所在的那一行（合成时是合成后的那一笔），提醒按「累计成交」看时用。
 */
export function tapeRows(trades: readonly Trade[], merge: boolean, orders?: Map<string, TapeRow>): TapeRow[] {
  const rows: TapeRow[] = []
  for (let index = trades.length - 1; index >= 0; index -= 1) {
    const trade = trades[index]
    const placement = placementOf(trade.price, trade.before)
    const last = rows[rows.length - 1]
    if (merge && last && last.time === trade.time && last.side === trade.side && trade.side !== 'unknown') {
      last.price = trade.price
      last.amount += trade.amount
      last.notional += trade.amount * trade.price
      last.prints += 1
      last.after = trade.after
      if (placement !== null && (last.placement === null || RANK[placement] > RANK[last.placement]))
        last.placement = placement
      orders?.set(trade.id, last)
      continue
    }
    const row: TapeRow = {
      id: trade.id,
      time: trade.time,
      side: trade.side,
      price: trade.price,
      firstPrice: trade.price,
      amount: trade.amount,
      notional: trade.amount * trade.price,
      prints: 1,
      before: trade.before,
      after: trade.after,
      placement,
      tick: 0,
    }
    rows.push(row)
    orders?.set(trade.id, row)
  }
  let direction = 0
  let count = 0
  for (let index = 1; index < rows.length; index += 1) {
    const step = Math.sign(rows[index].price - rows[index - 1].price)
    if (step !== 0) {
      count = step === direction ? count + 1 : 1
      direction = step
    }
    rows[index].tick = direction * count
  }
  return rows.reverse()
}

/** 按数量单位取的量：美元是金额，币是数量。 */
export const quantityOf = (row: TapeRow, units: QuantityUnits) => (units === 'usd' ? row.notional : row.amount)

/** 量在 [min, max] 里（max 为 0 不设上限）。 */
export const inRange = (value: number, min: number, max: number) => value >= min && (max <= 0 || value <= max)

/**
 * 筛选：
 * - 方向、最小金额（美元）；
 * - Level 1 过滤（ATAS 的 Level 1 Filters，买一、卖一分开设）：成交时被吃的那一边（主动买吃卖一、主动卖吃买一）挂单量低于
 *   对应阈值的不显示，0 不过滤，没有报价的、方向不明的不过滤；
 * - 累计成交的量范围（ATAS 的 Cumulative Trades Filter，按数量单位）：只在合成时用，range 为 null 不过滤。
 */
export type TapeFilter = {
  side: TapeSide
  minNotional: number
  /** 买一、卖一各自的阈值：主动卖吃买一，看买一的挂单量；主动买吃卖一，看卖一的挂单量。 */
  level1BidMin: number
  level1AskMin: number
  units: QuantityUnits
  range: { min: number; max: number } | null
}

/** 被吃那一边的挂单量；方向不明的不猜（不过滤）。 */
const hitSize = (row: TapeRow): { size: number; min: 'level1AskMin' | 'level1BidMin' } | null => {
  const quote = row.before
  if (!quote || row.side === 'unknown') return null
  return row.side === 'buy'
    ? { size: quote.askSize, min: 'level1AskMin' }
    : { size: quote.bidSize, min: 'level1BidMin' }
}

export function filterRows(
  rows: readonly TapeRow[],
  { side, minNotional, level1BidMin, level1AskMin, units, range }: TapeFilter,
): TapeRow[] {
  const mins = { level1BidMin, level1AskMin }
  return rows.filter((row) => {
    if (side !== 'all' && row.side !== side) return false
    if (row.notional < minNotional) return false
    if (level1BidMin > 0 || level1AskMin > 0) {
      const hit = hitSize(row)
      if (hit !== null && mins[hit.min] > 0 && hit.size < mins[hit.min]) return false
    }
    return range === null || inRange(quantityOf(row, units), range.min, range.max)
  })
}

/** 最近 RECENT 行（不筛选）的平均金额与最大金额：加粗与强度条都按全部成交的「最近」算，不随筛选变。 */
export function recentStats(rows: readonly TapeRow[]): { average: number; max: number } {
  const recent = rows.slice(0, RECENT)
  if (recent.length === 0) return { average: 0, max: 0 }
  let sum = 0
  let max = 0
  for (const row of recent) {
    sum += row.notional
    max = Math.max(max, row.notional)
  }
  return { average: sum / recent.length, max }
}

export const isLarge = (row: TapeRow, average: number) => average > 0 && row.notional >= LARGE_MULTIPLE * average

/**
 * 速率与买方强弱的计数：成交按时间升序一笔一笔记进来，不受表里只留 MAX_TRADES 笔的限制（窗口长、成交快时 2000 笔撑不满）。
 * - 速率（ATAS 的 Tape Speed，窗口是它的 Tape Speed Filter）：记每笔的时刻，最多留 MAX_SPEED_WINDOW_MS；
 * - 买方强弱（ATAS 的 Buy/Sell Strength，公式不公开）：照 ATAS Market Pressure 公开的做法，主动买量、主动卖量各按半衰期做指数衰减，
 *   看买的占比；方向不明的不算。
 */
export type FlowMeter = { stamps: number[]; head: number; buy: number; sell: number; time: number }

/** 速率窗口最长多少（设置的上限）。 */
export const MAX_SPEED_WINDOW_MS = 120_000

export const emptyMeter = (): FlowMeter => ({ stamps: [], head: 0, buy: 0, sell: 0, time: -Infinity })

/** 衰减到 time：每过一个半衰期减半。 */
function decayTo(meter: FlowMeter, time: number, halfLifeMs: number) {
  if (time <= meter.time) return
  if (meter.time > -Infinity) {
    const factor = 2 ** (-(time - meter.time) / halfLifeMs)
    meter.buy *= factor
    meter.sell *= factor
  }
  meter.time = time
}

/** 记进一批成交（时间升序）。 */
export function meterAdd(meter: FlowMeter, trades: readonly Trade[], halfLifeMs: number): void {
  for (const trade of trades) {
    meter.stamps.push(trade.time)
    decayTo(meter, trade.time, halfLifeMs)
    if (trade.side === 'buy') meter.buy += trade.amount
    else if (trade.side === 'sell') meter.sell += trade.amount
  }
}

/**
 * 每秒几笔：最近 windowMs 毫秒里的笔数。since 是开始数的时刻（清空之后）：不到一个窗口时按实际过去的时间除，
 * 不然清空后的那一阵速率会被拉低；至少按一秒算，刚清空时不跳得离谱。
 */
export function meterRate(meter: FlowMeter, now: number, since = -Infinity, windowMs = RATE_WINDOW_MS): number {
  const { stamps } = meter
  while (meter.head < stamps.length && stamps[meter.head] <= now - MAX_SPEED_WINDOW_MS) meter.head += 1
  if (meter.head > 4096 && meter.head * 2 > stamps.length) {
    stamps.splice(0, meter.head)
    meter.head = 0
  }
  const window = Math.max(1000, Math.min(windowMs, now - since))
  let count = 0
  for (let index = stamps.length - 1; index >= meter.head && stamps[index] > now - window; index -= 1) count += 1
  return count / (window / 1000)
}

/** 买的占比（0–1），衰减到 now；最近没有成交是 null。 */
export function meterStrength(meter: FlowMeter, now: number, halfLifeMs: number): number | null {
  decayTo(meter, now, halfLifeMs)
  const total = meter.buy + meter.sell
  return total > 1e-12 ? meter.buy / total : null
}

/** 速率相对阈值的档：低于阈值、达到阈值、达到两倍阈值；阈值 0 或还没有速率不分档。 */
export type SpeedLevel = 'idle' | 'slow' | 'fast' | 'hot'
export function speedLevel(rate: number | null, threshold: number): SpeedLevel {
  if (rate === null || threshold <= 0) return 'idle'
  return rate >= threshold * 2 ? 'hot' : rate >= threshold ? 'fast' : 'slow'
}

/** 数量：按单位取币量或美元金额，再按写法缩写、留小数（@katana-ui/react/quant/format）。 */
export const formatSize = (row: TapeRow, units: QuantityUnits, format: SizeFormat = AUTO_SIZE) =>
  formatQuantity(quantityOf(row, units), units, format)

/** 平均量（ATAS 的 Avg.Vol.）：合成的这一笔里每一笔平均多少。 */
export const formatAverage = (row: TapeRow, units: QuantityUnits, format: SizeFormat = AUTO_SIZE) =>
  formatQuantity(quantityOf(row, units) / row.prints, units, format)

/** +/-：连续几笔就几个符号，超过 5 笔写成 +6 这样。 */
export function formatTick(tick: number): string {
  if (tick === 0) return ''
  const sign = tick > 0 ? '+' : '-'
  const count = Math.abs(tick)
  return count > 5 ? `${sign}${count}` : sign.repeat(count)
}
