// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel, DepthUpdate, OrderBook, Quote, Trade } from '@katanaview/chart'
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

/**
 * 成交价在成交那一刻的买一卖一里落在哪（ATAS Smart DOM 的 Intraspread / Above ask / Below bid，见 docs/parity/atas-x.md 的出处 [KB-cols]）：
 * inside 严格在买一卖一之间，above 高于卖一，below 低于买一；正好打在买一或卖一上、或缺了要比的那一边，是 null。
 */
export type SpreadPlace = 'inside' | 'above' | 'below'

export const SPREAD_PLACES: readonly SpreadPlace[] = ['inside', 'above', 'below']

export function spreadPlace(price: number, bid: number | null, ask: number | null): SpreadPlace | null {
  if (ask !== null && price > ask) return 'above'
  if (bid !== null && price < bid) return 'below'
  if (bid !== null && ask !== null && price > bid && price < ask) return 'inside'
  return null
}

type Flow = { amount: number; quote: number; count: number }
type Places = Record<SpreadPlace, Flow>

type Tally = {
  buy: number
  sell: number
  buyQuote: number
  sellQuote: number
  buyCount: number
  sellCount: number
  /** 主动买、主动卖里按成交价位置分的量（价差内 / 穿卖一 / 穿买一列）。 */
  buyPlaces: Places
  sellPlaces: Places
}

const emptyPlaces = (): Places => ({
  inside: { amount: 0, quote: 0, count: 0 },
  above: { amount: 0, quote: 0, count: 0 },
  below: { amount: 0, quote: 0, count: 0 },
})

const emptyTally = (): Tally => ({
  buy: 0,
  sell: 0,
  buyQuote: 0,
  sellQuote: 0,
  buyCount: 0,
  sellCount: 0,
  buyPlaces: emptyPlaces(),
  sellPlaces: emptyPlaces(),
})

const addPlaces = (into: Places, from: Places) => {
  for (const place of SPREAD_PLACES) {
    into[place].amount += from[place].amount
    into[place].quote += from[place].quote
    into[place].count += from[place].count
  }
}

/** 把 from 的主动买、主动卖都加到 into 上（按最小价位存的同一档）。 */
const addTally = (into: Tally, from: Tally) => {
  into.buy += from.buy
  into.sell += from.sell
  into.buyQuote += from.buyQuote
  into.sellQuote += from.sellQuote
  into.buyCount += from.buyCount
  into.sellCount += from.sellCount
  addPlaces(into.buyPlaces, from.buyPlaces)
  addPlaces(into.sellPlaces, from.sellPlaces)
}

/** 成交到达时盘口的买一卖一（没有那一边是 null）。 */
export type Touch = { bid: number | null; ask: number | null }

/**
 * 自清的最短间隔。照 flowsurface 的 TradeStore::maybe_cleanup（GPL-3.0，2026-10-22 读自其源码 data/src/panel/ladder.rs）：
 * 最老的一笔超出保留时长再多一截（保留时长的十分之一）才清一次，不每来一笔都重算。flowsurface 那一截最少 5 秒，
 * 它的保留是分钟级；ATAS 的当前成交几秒就自清，这里最少 250 毫秒。
 */
const MIN_PRUNE_STEP = 250

type Recent = { trade: Trade; place: SpreadPlace | null }

/** 最新一笔成交：画「最新成交」列用。 */
export type LastTrade = { ticks: number; amount: number; quote: number; side: 'buy' | 'sell' }

/**
 * 主动买卖的累计：按最小价位存，换合并档位不丢数；换品种、改保留时长时新建一个。
 * retention 是保留时长（毫秒）：0 是从打开起一直累计（OpenMarket 的做法）；大于 0 时只算最近这么久的成交（ATAS 的当前成交自清）。
 */
export class TradeTally {
  readonly byTick = new Map<number, Tally>()
  last: LastTrade | null = null
  /** 保留窗口里的成交与它的位置，按时间先后；只在设了保留时长时记，自清后从它重建 byTick。 */
  private recent: Recent[] = []
  /**
   * 恢复点（ATAS 直方轮廓的 X 清空、R 恢复，见 docs/parity/atas-x.md 的出处 [KB-cols]）：清空时把清掉的累计存起来，
   * 连清几次就一直往上加，「恢复」把它加回当前的累计，「重置」连它一起丢掉。设了保留时长时存的是逐笔，恢复后照常按时间自清，
   * 没恢复时也按同样的保留时长自清（prune），不让清掉的逐笔一直留在内存里。last 是最近一次清空前的最新成交。
   */
  private saved: { byTick: Map<number, Tally>; recent: Recent[]; last: LastTrade | null } | null = null

  constructor(
    readonly tick: number,
    readonly retention = 0,
  ) {}

  /**
   * touch 是这批成交到达时盘口的买一卖一。数据源给了成交前的买一卖一（trade.before，撮合顺序里算好的）就用它，
   * 没给（交易所的逐笔一般不带）就用 touch：盘口与逐笔是两条流，到达先后不保证跟撮合一样，扫单时会差一两笔。
   */
  add(trades: readonly Trade[], touch: Touch = { bid: null, ask: null }): void {
    for (const trade of trades) {
      if (trade.side === 'unknown') continue
      const place = placeOf(trade.price, trade.before, touch)
      this.count(trade, place)
      if (this.retention > 0) this.recent.push({ trade, place })
      this.last = {
        ticks: Math.round(trade.price / this.tick),
        amount: trade.amount,
        quote: trade.amount * trade.price,
        side: trade.side,
      }
    }
  }

  /** 清空主动买卖（ATAS 的 Clear Current Trades）；最新成交也一起清。清掉的累计存进恢复点。 */
  clear(): void {
    const saved = (this.saved ??= {
      byTick: new Map<number, Tally>(),
      recent: [] as Recent[],
      last: null as LastTrade | null,
    })
    // 连清几次只留最近一次有成交的清空前的那个：清空后没新成交就再清，不拿 null 盖掉它。
    if (this.last !== null) saved.last = this.last
    for (const [ticks, entry] of this.byTick) {
      const into = saved.byTick.get(ticks)
      if (into) addTally(into, entry)
      else saved.byTick.set(ticks, entry)
    }
    saved.recent = saved.recent.concat(this.recent)
    this.byTick.clear()
    this.recent = []
    this.last = null
  }

  /** 恢复（ATAS 直方轮廓的 R）：把清空前的累计加回来，清空后新来的成交照留；恢复一次后恢复点就用掉了。 */
  restore(): void {
    const saved = this.saved
    if (saved === null) return
    this.saved = null
    // 清空后有新成交就以新的为准。
    if (this.last === null) this.last = saved.last
    if (this.retention > 0) {
      // 逐笔按时间合回去再重建：恢复之后自清照常按时间丢最老的。
      this.recent = [...saved.recent, ...this.recent].sort((a, b) => a.trade.time - b.trade.time)
      this.byTick.clear()
      for (const { trade, place } of this.recent) this.count(trade, place)
      return
    }
    for (const [ticks, entry] of saved.byTick) {
      const into = this.byTick.get(ticks)
      if (into) addTally(into, entry)
      else this.byTick.set(ticks, entry)
    }
  }

  /** 重置轮廓（ATAS 的 Reset Volume Profile 热键）：清空，并丢掉恢复点。 */
  reset(): void {
    this.clear()
    this.saved = null
  }

  /** 按交易所时间 now 丢掉保留时长以外的成交；丢了返回 true。 */
  prune(now: number): boolean {
    if (this.retention <= 0) return false
    const keepFrom = now - this.retention
    const slack = this.retention + Math.max(this.retention / 10, MIN_PRUNE_STEP)
    const savedRecent = this.saved?.recent
    if (this.saved && savedRecent?.[0] !== undefined && now - savedRecent[0].trade.time >= slack) {
      // 恢复点里的逐笔也按同样的保留时长丢；byTick 在设了保留时长时不用，不管。
      this.saved.recent = savedRecent.filter((entry) => entry.trade.time >= keepFrom)
    }
    const oldest = this.recent[0]
    if (oldest === undefined) return false
    if (now - oldest.trade.time < slack) return false
    let removed = 0
    while (removed < this.recent.length && this.recent[removed].trade.time < keepFrom) removed += 1
    if (removed === 0) return false
    this.recent.splice(0, removed)
    this.byTick.clear()
    for (const { trade, place } of this.recent) this.count(trade, place)
    return true
  }

  private count(trade: Trade, place: SpreadPlace | null): void {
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
    if (place === null) return
    const flow = (trade.side === 'buy' ? entry.buyPlaces : entry.sellPlaces)[place]
    flow.amount += trade.amount
    flow.quote += trade.amount * trade.price
    flow.count += 1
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
        addPlaces(target.buyPlaces, entry.buyPlaces)
      }
      if (entry.sellCount > 0) {
        const target = slot(bidBucket(ticks, step))
        target.sell += entry.sell
        target.sellQuote += entry.sellQuote
        target.sellCount += entry.sellCount
        addPlaces(target.sellPlaces, entry.sellPlaces)
      }
    }
    return out
  }
}

const placeOf = (price: number, before: Quote | undefined, touch: Touch) =>
  before ? spreadPlace(price, before.bid, before.ask) : spreadPlace(price, touch.bid, touch.ask)

type Change = { stack: number; pull: number; stackQuote: number; pullQuote: number }

/**
 * 挂单增减（ATAS 的 Depth changes）：从打开（或上次清空）起，每个价位的挂单加了多少（Stacking）、撤了多少（Pulling）。
 * 每来一条增量，跟本里这一价位原来的量比；成交吃掉的也算撤（盘口增量分不出是撤单还是成交）。
 * 整本不算：重连后的整本跟断线前比，差的是断线那段时间，不是一次变化。按最小价位存，换合并档位不丢数。
 */
export class DepthChanges {
  private readonly bids = new Map<number, Change>()
  private readonly asks = new Map<number, Change>()

  constructor(readonly tick: number) {}

  /** 在这条更新用到本上之前调。 */
  record(book: OrderBook, update: DepthUpdate): void {
    if (update.snapshot || book.time === null) return
    this.side(book.bids, update.bids, this.bids)
    this.side(book.asks, update.asks, this.asks)
  }

  clear(): void {
    this.bids.clear()
    this.asks.clear()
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

  private side(current: ReadonlyMap<number, number>, levels: readonly DepthLevel[], into: Map<number, Change>) {
    for (const { price, amount } of levels) {
      const diff = amount - (current.get(price) ?? 0)
      if (diff === 0) continue
      const ticks = Math.round(price / this.tick)
      let entry = into.get(ticks)
      if (!entry) into.set(ticks, (entry = { stack: 0, pull: 0, stackQuote: 0, pullQuote: 0 }))
      if (diff > 0) {
        entry.stack += diff
        entry.stackQuote += diff * price
      } else {
        entry.pull -= diff
        entry.pullQuote -= diff * price
      }
    }
  }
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
  /** 价差内 / 穿卖一 / 穿买一的成交（主动买往上归、主动卖往下归，同主动买卖列）；按 flow 是量或笔数。 */
  inside: number | null
  above: number | null
  below: number | null
  /** (Buys − Sells) / (Buys + Sells)，-1 到 1，按成交量算；没有成交是 null。 */
  delta: number | null
  /** 最新一笔成交落在这一档时它的量与方向。 */
  last: { amount: number; side: 'buy' | 'sell' } | null
  /** 挂单增减；撤单为负。 */
  change: number | null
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
    const placed = (place: SpreadPlace) => {
      if (!traded) return null
      const both = [traded.buyPlaces[place], traded.sellPlaces[place]]
      const sum = both.reduce((total, f) => total + (flow === 'count' ? f.count : usd ? f.quote : f.amount), 0)
      return sum > 0 ? sum : null
    }
    const change = changed?.get(index)
    rows.push({
      index,
      price,
      bid: bid === undefined ? null : usd ? bid * price : bid,
      ask: ask === undefined ? null : usd ? ask * price : ask,
      buys: buys > 0 ? buys : null,
      sells: sells > 0 ? sells : null,
      volume: buys + sells > 0 ? buys + sells : null,
      inside: placed('inside'),
      above: placed('above'),
      below: placed('below'),
      delta: traded && traded.buy + traded.sell > 0 ? (traded.buy - traded.sell) / (traded.buy + traded.sell) : null,
      last: last && lastIndex === index ? { amount: usd ? last.quote : last.amount, side: last.side } : null,
      change: change === undefined || change === 0 ? null : change,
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
