// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel, DepthUpdate, OrderBook, Trade } from '@katanaview/chart'
import { askBucket, bidBucket, groupSide } from '../kit/grouping'

// 市场深度（DOM）的模型：把盘口与逐笔按价位合并成一行一行，纯函数，画法只管把行画出来。
// 照 OpenMarket 的 Order Book DOM（2026-10-06 读自其用户指南与文档截图）：
// - 六列：Bids、Buys、Price、Sells、Asks、Delta；Delta = (Buys − Sells) / (Buys + Sells)。
// - Buys / Sells 是主动买卖的累计量，默认从面板打开起一直累加；设了保留时长就只算最近那么久（ATAS 的当前成交自清）。
// - 买单与卖单的条长、热力都按「相对最大深度」：这里取看得见的那些行里最大的一档。
// 价格一律换成「第几个最小变动价位」的整数来算，免得浮点数在合并时对不齐。

/** 单位：币（基础币）或美元（按价位折算）。 */
export type Units = 'base' | 'usd'

/** 成交列按什么累计：成交量，或成交笔数（ATAS 直方轮廓的 Trades 模式）。 */
export type FlowMode = 'volume' | 'count'

/** 挂单增减列看哪一种（照 ATAS 7.0.10 的 Depth changes：Pulling And Stacking / Stacking / Pulling）。 */
export type ChangeMode = 'both' | 'stacking' | 'pulling'

type Tally = { buy: number; sell: number; buyQuote: number; sellQuote: number; buyCount: number; sellCount: number }

const emptyTally = (): Tally => ({ buy: 0, sell: 0, buyQuote: 0, sellQuote: 0, buyCount: 0, sellCount: 0 })

/**
 * 自清的最短间隔。照 flowsurface 的 TradeStore::maybe_cleanup（GPL-3.0，2026-10-22 读自其源码 data/src/panel/ladder.rs）：
 * 最老的一笔超出保留时长再多一截（保留时长的十分之一）才清一次，不每来一笔都重算。flowsurface 那一截最少 5 秒，
 * 它的保留是分钟级；ATAS 的当前成交几秒就自清，这里最少 250 毫秒。
 */
const MIN_PRUNE_STEP = 250

/** 最新一笔成交：画「最新成交」列用。 */
export type LastTrade = { ticks: number; amount: number; quote: number; side: 'buy' | 'sell' }

/**
 * 主动买卖的累计：按最小价位存，换合并档位不丢数；换品种、改保留时长时新建一个。
 * retention 是保留时长（毫秒）：0 是从打开起一直累计（OpenMarket 的做法）；大于 0 时只算最近这么久的成交（ATAS 的当前成交自清）。
 */
export class TradeTally {
  readonly byTick = new Map<number, Tally>()
  last: LastTrade | null = null
  /** 保留窗口里的成交，按时间先后；只在设了保留时长时记，自清后从它重建 byTick。 */
  private readonly recent: Trade[] = []

  constructor(
    readonly tick: number,
    readonly retention = 0,
  ) {}

  add(trades: readonly Trade[]): void {
    for (const trade of trades) {
      if (trade.side === 'unknown') continue
      this.count(trade)
      if (this.retention > 0) this.recent.push(trade)
      this.last = {
        ticks: Math.round(trade.price / this.tick),
        amount: trade.amount,
        quote: trade.amount * trade.price,
        side: trade.side,
      }
    }
  }

  /** 清空主动买卖（ATAS 的 Clear Current Trades）；最新成交也一起清。 */
  clear(): void {
    this.byTick.clear()
    this.recent.length = 0
    this.last = null
  }

  /** 按交易所时间 now 丢掉保留时长以外的成交；丢了返回 true。 */
  prune(now: number): boolean {
    const oldest = this.recent[0]
    if (this.retention <= 0 || oldest === undefined) return false
    if (now - oldest.time < this.retention + Math.max(this.retention / 10, MIN_PRUNE_STEP)) return false
    const keepFrom = now - this.retention
    let removed = 0
    while (removed < this.recent.length && this.recent[removed].time < keepFrom) removed += 1
    if (removed === 0) return false
    this.recent.splice(0, removed)
    this.byTick.clear()
    for (const trade of this.recent) this.count(trade)
    return true
  }

  private count(trade: Trade): void {
    const ticks = Math.round(trade.price / this.tick)
    let entry = this.byTick.get(ticks)
    if (!entry) this.byTick.set(ticks, (entry = emptyTally()))
    if (trade.side === 'buy') {
      entry.buy += trade.amount
      entry.buyQuote += trade.amount * trade.price
      entry.buyCount += 1
    } else {
      entry.sell += trade.amount
      entry.sellQuote += trade.amount * trade.price
      entry.sellCount += 1
    }
  }

  /** 按档位合并：主动买往上归、主动卖往下归。 */
  grouped(step: number): Map<number, Tally> {
    const out = new Map<number, Tally>()
    const slot = (index: number) => {
      let entry = out.get(index)
      if (!entry) out.set(index, (entry = emptyTally()))
      return entry
    }
    for (const [ticks, entry] of this.byTick) {
      if (entry.buyCount > 0) {
        const target = slot(askBucket(ticks, step))
        target.buy += entry.buy
        target.buyQuote += entry.buyQuote
        target.buyCount += entry.buyCount
      }
      if (entry.sellCount > 0) {
        const target = slot(bidBucket(ticks, step))
        target.sell += entry.sell
        target.sellQuote += entry.sellQuote
        target.sellCount += entry.sellCount
      }
    }
    return out
  }
}

type Change = { stack: number; pull: number; stackQuote: number; pullQuote: number; cancel: number }

/**
 * 挂单减少与成交对上的时间窗（毫秒，按交易所时间）：同一价位、同一侧（主动卖吃买盘、主动买吃卖盘）上，挂单减少和成交的时间
 * 相差不超过这么久，就把减少里成交那一部分算「被吃掉」。盘口增量与逐笔是两路推送、到达先后不定（Binance 盘口 100 毫秒一批），
 * 所以不论谁先到都配：先到的那一方没配完的量一笔一笔记着等另一方，每笔照它自己的时间超过时间窗就作废。
 */
export const MATCH_WINDOW = 1000

type BookSide = 'bid' | 'ask'

/** 一笔还没配上的量（成交或撤单）与它的时间；同一侧同一价位的按时间先后排。 */
type Pending = { amount: number; time: number }

type PendingBook = Record<BookSide, Map<number, Pending[]>>

const pendingBook = (): PendingBook => ({ bid: new Map(), ask: new Map() })

/**
 * 把一个价位上挂单的减少量拆成「被成交吃掉」与「撤单」（ATAS 7.0.10 Combined Changes + Trades）：
 * 同一时间窗里这一价的成交量先抵减少量，剩下的才是撤单；撤单不会小于 0，吃掉的也不会多过减少量。
 */
export function splitDecrease(decrease: number, traded: number): { eaten: number; cancelled: number } {
  const eaten = Math.min(Math.max(decrease, 0), Math.max(traded, 0))
  return { eaten, cancelled: Math.max(0, decrease - traded) }
}

/** 增减与成交列的一格：挂单净增减（扣掉被成交吃掉的，撤单为负）与这一价的成交量（主动买 + 主动卖）。 */
export type CombinedCell = { change: number; traded: number }

/**
 * 挂单增减（ATAS 的 Depth changes）：从打开（或上次清空）起，每个价位的挂单加了多少（Stacking）、撤了多少（Pulling）。
 * 每来一条增量，跟本里这一价位原来的量比；「挂单增减」列里成交吃掉的也算撤（盘口增量分不出是撤单还是成交）。
 * 「增减与成交」列另记每个价位的成交，按 splitDecrease 把减少拆成被吃掉的与撤单，只把撤单算进净增减。
 * 整本不算：重连后的整本跟断线前比，差的是断线那段时间，不是一次变化。按最小价位存，换合并档位不丢数。
 */
export class DepthChanges {
  private readonly bids = new Map<number, Change>()
  private readonly asks = new Map<number, Change>()
  /** 每个价位的成交（主动买往上归、主动卖往下归，跟主动买卖列一样）。 */
  private readonly trades = new Map<number, { buy: number; sell: number }>()
  /** 每一侧每个价位上还没配上挂单减少的成交：主动卖记在买盘、主动买记在卖盘（它吃的那一侧）。 */
  private readonly loneTrades = pendingBook()
  /** 每一侧每个价位上已经算成撤单、还等着同一时间窗里迟到的成交来改判的减少。 */
  private readonly lonePulls = pendingBook()

  constructor(readonly tick: number) {}

  /** 在这条更新用到本上之前调。 */
  record(book: OrderBook, update: DepthUpdate): void {
    if (update.snapshot || book.time === null) return
    this.side(book.bids, update.bids, 'bid', update.time)
    this.side(book.asks, update.asks, 'ask', update.time)
  }

  /**
   * 记成交：它吃的那一侧（主动卖吃买盘、主动买吃卖盘）这一价刚撤的挂单在时间窗里就改判成被吃掉，剩下的等那一侧之后的
   * 挂单减少来配。方向不明的不计。
   */
  trade(trades: readonly Trade[]): void {
    for (const trade of trades) {
      if (trade.side === 'unknown') continue
      const ticks = Math.round(trade.price / this.tick)
      let entry = this.trades.get(ticks)
      if (!entry) this.trades.set(ticks, (entry = { buy: 0, sell: 0 }))
      entry[trade.side] += trade.amount
      const side: BookSide = trade.side === 'buy' ? 'ask' : 'bid'
      const eaten = take(this.lonePulls[side], ticks, trade.amount, trade.time)
      const change = eaten > 0 ? this.changes(side).get(ticks) : undefined
      if (change) change.cancel -= eaten
      const rest = trade.amount - eaten
      if (rest > 0) pend(this.loneTrades[side], ticks, rest, trade.time)
    }
  }

  clear(): void {
    this.bids.clear()
    this.asks.clear()
    this.trades.clear()
    for (const side of ['bid', 'ask'] as const) {
      this.loneTrades[side].clear()
      this.lonePulls[side].clear()
    }
  }

  /** 按档位合并（买盘往下归、卖盘往上归，跟盘口一样），返回档位 → 变化量（撤单为负）。 */
  grouped(step: number, mode: ChangeMode, units: Units): Map<number, number> {
    const out = new Map<number, number>()
    const usd = units === 'usd'
    const add = (changes: Map<number, Change>, bucket: (ticks: number, step: number) => number) => {
      for (const [ticks, change] of changes) {
        const stack = mode === 'pulling' ? 0 : usd ? change.stackQuote : change.stack
        const pull = mode === 'stacking' ? 0 : usd ? change.pullQuote : change.pull
        if (stack === 0 && pull === 0) continue
        const index = bucket(ticks, step)
        out.set(index, (out.get(index) ?? 0) + stack - pull)
      }
    }
    add(this.bids, bidBucket)
    add(this.asks, askBucket)
    return out
  }

  /**
   * 增减与成交列，按档位合并：净增减跟 grouped 一样按三种模式算，只是减少里扣掉被成交吃掉的（只算撤单）；
   * 成交量按主动方向归档（买往上、卖往下），跟主动买卖列对得上。
   */
  combined(step: number, mode: ChangeMode, units: Units): Map<number, CombinedCell> {
    const out = new Map<number, CombinedCell>()
    const usd = units === 'usd'
    const cell = (index: number) => {
      let entry = out.get(index)
      if (!entry) out.set(index, (entry = { change: 0, traded: 0 }))
      return entry
    }
    const add = (changes: Map<number, Change>, bucket: (ticks: number, step: number) => number) => {
      for (const [ticks, change] of changes) {
        const price = ticks * this.tick
        const stack = mode === 'pulling' ? 0 : usd ? change.stackQuote : change.stack
        const cancel = mode === 'stacking' ? 0 : usd ? change.cancel * price : change.cancel
        if (stack === 0 && cancel === 0) continue
        cell(bucket(ticks, step)).change += stack - cancel
      }
    }
    add(this.bids, bidBucket)
    add(this.asks, askBucket)
    for (const [ticks, { buy, sell }] of this.trades) {
      const price = ticks * this.tick
      if (buy > 0) cell(askBucket(ticks, step)).traded += usd ? buy * price : buy
      if (sell > 0) cell(bidBucket(ticks, step)).traded += usd ? sell * price : sell
    }
    return out
  }

  private changes(side: BookSide): Map<number, Change> {
    return side === 'bid' ? this.bids : this.asks
  }

  private side(current: ReadonlyMap<number, number>, levels: readonly DepthLevel[], side: BookSide, time: number) {
    const into = this.changes(side)
    for (const { price, amount } of levels) {
      const diff = amount - (current.get(price) ?? 0)
      if (diff === 0) continue
      const ticks = Math.round(price / this.tick)
      let entry = into.get(ticks)
      if (!entry) into.set(ticks, (entry = { stack: 0, pull: 0, stackQuote: 0, pullQuote: 0, cancel: 0 }))
      if (diff > 0) {
        entry.stack += diff
        entry.stackQuote += diff * price
        continue
      }
      entry.pull -= diff
      entry.pullQuote -= diff * price
      // 减少量先跟这一侧这一价时间窗里还没配上的成交抵，剩下的算撤单，并记着等迟到的成交。
      const cancelled = -diff - take(this.loneTrades[side], ticks, -diff, time)
      entry.cancel += cancelled
      if (cancelled > 0) pend(this.lonePulls[side], ticks, cancelled, time)
    }
  }
}

/** 丢掉比 time 早出时间窗的那几笔（按时间先后排，过期的都在前头）。 */
function expire(queue: Pending[], time: number) {
  let stale = 0
  while (stale < queue.length && time - queue[stale].time > MATCH_WINDOW) stale += 1
  if (stale > 0) queue.splice(0, stale)
}

/** 记一笔还没配上的量；每笔留着自己的时间，照它自己的时间过期，后来的不给前面的续命。 */
function pend(into: Map<number, Pending[]>, ticks: number, amount: number, time: number) {
  const queue = into.get(ticks)
  if (!queue) {
    into.set(ticks, [{ amount, time }])
    return
  }
  expire(queue, time)
  queue.push({ amount, time })
}

/** 从这一价还没配上的量里按先后取至多 want（只取跟 time 相差不超过时间窗的），返回取到多少。 */
function take(from: Map<number, Pending[]>, ticks: number, want: number, time: number): number {
  const queue = from.get(ticks)
  if (!queue) return 0
  expire(queue, time)
  let taken = 0
  for (const entry of queue) {
    if (taken >= want) break
    if (Math.abs(entry.time - time) > MATCH_WINDOW) continue
    const { eaten } = splitDecrease(want - taken, entry.amount)
    entry.amount -= eaten
    taken += eaten
  }
  const left = queue.filter((entry) => entry.amount > 0)
  if (left.length > 0) from.set(ticks, left)
  else from.delete(ticks)
  return taken
}

export type DomRow = {
  /** 档位序号；价格 = index × step × tick。 */
  index: number
  price: number
  bid: number | null
  ask: number | null
  /** 主动买 / 主动卖 / 合计：按 flow 是量（币或美元）或笔数。 */
  buys: number | null
  sells: number | null
  volume: number | null
  /** (Buys − Sells) / (Buys + Sells)，-1 到 1，按成交量算；没有成交是 null。 */
  delta: number | null
  /** 最新一笔成交落在这一档时它的量与方向。 */
  last: { amount: number; side: 'buy' | 'sell' } | null
  /** 挂单增减；撤单为负。 */
  change: number | null
  /** 增减与成交：挂单净增减（只算撤单，不算被吃掉的）与这一价的成交量；两样都没有是 null。 */
  combined: { change: number | null; traded: number | null } | null
  /** 买一所在的那一行。 */
  best: boolean
}

export type DomInput = {
  bids: ReadonlyMap<number, number>
  asks: ReadonlyMap<number, number>
  tally: TradeTally
  changes?: DepthChanges
  tick: number
  /** 合并档位（最小变动价位的倍数）。 */
  step: number
  units: Units
  flow?: FlowMode
  changeMode?: ChangeMode
  /** 最上面一行的档位序号；往下一行减一。 */
  top: number
  count: number
}

/** 从最上面一行往下 count 行。盘口里没有的价位也出一行（各列为空），跟 OpenMarket 一样是连续的价梯。 */
export function domRows({
  bids,
  asks,
  tally,
  changes,
  tick,
  step,
  units,
  flow = 'volume',
  changeMode = 'both',
  top,
  count,
}: DomInput): DomRow[] {
  const bidLevels = groupSide(bids, tick, step, 'bid')
  const askLevels = groupSide(asks, tick, step, 'ask')
  const trades = tally.grouped(step)
  const changed = changes?.grouped(step, changeMode, units)
  const combined = changes?.combined(step, changeMode, units)
  const best = bestBidIndex(bidLevels)
  const usd = units === 'usd'
  const last = tally.last
  // 最新成交按主动方向归档，跟主动买卖列一样：买往上、卖往下。
  const lastIndex = last && (last.side === 'buy' ? askBucket(last.ticks, step) : bidBucket(last.ticks, step))
  const rows: DomRow[] = []
  for (let offset = 0; offset < count; offset += 1) {
    const index = top - offset
    const price = index * step * tick
    const bid = bidLevels.get(index)
    const ask = askLevels.get(index)
    const traded = trades.get(index)
    const measure = (side: 'buy' | 'sell') => {
      if (!traded) return 0
      if (flow === 'count') return side === 'buy' ? traded.buyCount : traded.sellCount
      if (usd) return side === 'buy' ? traded.buyQuote : traded.sellQuote
      return side === 'buy' ? traded.buy : traded.sell
    }
    const buys = measure('buy')
    const sells = measure('sell')
    const change = changed?.get(index)
    const cell = combined?.get(index)
    const cellChange = cell && cell.change !== 0 ? cell.change : null
    const cellTraded = cell && cell.traded > 0 ? cell.traded : null
    rows.push({
      index,
      price,
      bid: bid === undefined ? null : usd ? bid * price : bid,
      ask: ask === undefined ? null : usd ? ask * price : ask,
      buys: buys > 0 ? buys : null,
      sells: sells > 0 ? sells : null,
      volume: buys + sells > 0 ? buys + sells : null,
      delta: traded && traded.buy + traded.sell > 0 ? (traded.buy - traded.sell) / (traded.buy + traded.sell) : null,
      last: last && lastIndex === index ? { amount: usd ? last.quote : last.amount, side: last.side } : null,
      change: change === undefined || change === 0 ? null : change,
      combined: cellChange === null && cellTraded === null ? null : { change: cellChange, traded: cellTraded },
      best: index === best,
    })
  }
  return rows
}

/** 买一所在的档位；没有买单是 null。 */
export function bestBidIndex(bidLevels: ReadonlyMap<number, number>): number | null {
  let best: number | null = null
  for (const index of bidLevels.keys()) if (best === null || index > best) best = index
  return best
}

/** 让买一落在第 middle 行时，最上面一行的档位。 */
export const topForCenter = (center: number, middle: number) => center + middle

/**
 * 热力强度 0–1：相对最大深度，再按灵敏度做一次幂。灵敏度 50 是线性；往上调，小单也亮（幂小于 1）；
 * 往下调，只有大墙亮（幂大于 1）。OpenMarket 只说滑块调「热力高亮的强度，让流动性墙更显眼」，没给公式。
 */
export function heat(value: number, max: number, sensitivity: number): number {
  if (max <= 0 || value <= 0) return 0
  const gamma = 2 ** ((50 - sensitivity) / 25)
  return Math.min(1, (value / max) ** gamma)
}

/** 数字怎么写：abbreviate 是大数缩写成 K / M / B（ATAS 的 Minimize volume values）；digits 是小数位，负数是自动。 */
export type AmountFormat = { abbreviate: boolean; digits: number }

export const DEFAULT_AMOUNT_FORMAT: AmountFormat = { abbreviate: true, digits: -1 }

/**
 * 数量的显示。小数位自动时：缩写的话小于 100 留两位、到 1 万取整、再大用 K（一位）/ M / B（两位）；不缩写的话小于 100 留两位、再大取整。
 * 设了小数位就每一档都用它。负数（撤单）前面写「−」。
 */
export function formatAmount(value: number, format: AmountFormat = DEFAULT_AMOUNT_FORMAT): string {
  if (value < 0) return `−${formatAmount(-value, format)}`
  const fixed = (shown: number, auto: number) => shown.toFixed(format.digits >= 0 ? format.digits : auto)
  if (format.abbreviate) {
    if (value >= 1e9) return `${fixed(value / 1e9, 2)}B`
    if (value >= 1e6) return `${fixed(value / 1e6, 2)}M`
    if (value >= 1e4) return `${fixed(value / 1e3, 1)}K`
  }
  return fixed(value, value >= 100 ? 0 : 2)
}

export function formatDelta(delta: number): string {
  const percent = Math.round(delta * 100)
  return `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${Math.abs(percent)}%`
}
