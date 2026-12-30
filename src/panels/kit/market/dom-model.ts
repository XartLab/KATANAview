// SPDX-License-Identifier: AGPL-3.0-only
import type { OrderEvent } from '@katanaview/chart/datafeed'
import type { DepthLevel, DepthUpdate, OrderBook, Quote, Trade } from '@katanaview/chart'
import { askBucket, bidBucket, groupSide } from '../toolbar/grouping'

/** 一行上我们的挂单：买、卖各一个数量（同一行两边都有时左右并排写），ids 是这一行所有委托号（拖一行 = 一起拖）。 */
export type MineCell = { buy: number; sell: number; stop: boolean; ids: string[] }

// 市场深度（DOM）的模型：把盘口与逐笔按价位合并成一行一行，纯函数，画法只管把行画出来。
// 照 OpenMarket 的 Order Book DOM（2026-10-06 读自其用户指南与文档截图）：
// - 六列：Bids、Buys、Price、Sells、Asks、Delta；Delta = (Buys − Sells) / (Buys + Sells)。
// - Buys / Sells 是主动买卖的累计量，默认从面板打开起一直累加；设了保留时长就只算最近那么久（ATAS 的当前成交自清）。
// - 买单与卖单的条长、热力都按「相对最大深度」：这里取看得见的那些行里最大的一档。
// 价格一律换成「第几个最小变动价位」的整数来算，免得浮点数在合并时对不齐。

/** 单位：币（基础币）或美元（按价位折算）。 */
export type Units = 'base' | 'usd'

/** 买卖单两列怎么写：单档（这一价挂了多少）或累计（从最优价往外加到这一价一共多少）。 */
export type DepthMode = 'single' | 'cumulative'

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

  readonly tick: number
  readonly retention: number
  constructor(tick: number, retention = 0) {
    this.tick = tick
    this.retention = retention
  }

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

  readonly tick: number
  constructor(tick: number) {
    this.tick = tick
  }

  /** 有逐笔委托时直接按事件统计，成交不会再被推断成撤单。 */
  recordOrders(events: readonly OrderEvent[]) {
    for (const event of events) {
      if (event.kind === 'trade') {
        if (event.side === 'unknown') continue
        const ticks = Math.round(event.price / this.tick)
        let traded = this.trades.get(ticks)
        if (!traded) this.trades.set(ticks, (traded = { buy: 0, sell: 0 }))
        traded[event.side] += event.amount
        continue
      }
      const ticks = Math.round(event.price / this.tick)
      const into = this.changes(event.side === 'buy' ? 'bid' : 'ask')
      let change = into.get(ticks)
      if (!change) into.set(ticks, (change = { stack: 0, pull: 0, stackQuote: 0, pullQuote: 0, cancel: 0 }))
      if (event.kind === 'add') {
        change.stack += event.amount
        change.stackQuote += event.amount * event.price
      } else {
        change.pull += event.amount
        change.cancel += event.amount
        change.pullQuote += event.amount * event.price
      }
    }
  }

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

/**
 * 没配上的量最多留多久（毫秒，按它自己这一路的交易所时间）。正常是等另一路推送追上来再按时间窗淘汰（take 里做）；
 * 另一路停了（断线、没人在这一价成交或撤单）时，没人来取，队列会一直长，所以自己这一路走远了也扔。
 */
export const PENDING_LIFE = MATCH_WINDOW * 30

/** 丢掉比 time 早出 window 的那几笔（按时间先后排，过期的都在前头）。 */
function expire(queue: Pending[], time: number, window: number) {
  let stale = 0
  while (stale < queue.length && time - queue[stale].time > window) stale += 1
  if (stale > 0) queue.splice(0, stale)
}

/**
 * 记一笔还没配上的量；每笔留着自己的时间。不拿同一路后来一笔的时间去淘汰前一笔：另一路可能还没推到前一笔的时间窗里
 * （成交先到、盘口后到），按时间窗淘汰是另一路来取的时候做的（take）。
 */
function pend(into: Map<number, Pending[]>, ticks: number, amount: number, time: number) {
  const queue = into.get(ticks)
  if (!queue) {
    into.set(ticks, [{ amount, time }])
    return
  }
  expire(queue, time, PENDING_LIFE)
  queue.push({ amount, time })
}

/** 从这一价还没配上的量里按先后取至多 want（只取跟 time 相差不超过时间窗的），返回取到多少。 */
function take(from: Map<number, Pending[]>, ticks: number, want: number, time: number): number {
  const queue = from.get(ticks)
  if (!queue) return 0
  // 来取的这一路已经走到 time 了，它以后的量都不早于 time，早出时间窗的没配上的量不会再有人来配。
  expire(queue, time, MATCH_WINDOW)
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
  /** 从买一或卖一累计到这一价位，合并档位及折算单位均同挂单。 */
  total?: number | null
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
  /** 增减与成交：挂单净增减（只算撤单，不算被吃掉的）与这一价的成交量；两样都没有是 null。 */
  combined: { change: number | null; traded: number | null } | null
  /** 我们自己挂在这一档的委托（点价下单，#1700）；没有是 null。 */
  mine?: MineCell | null
  /** 这一档自己的买单、卖单量（显示单位）；累计模式下 bid / ask 是累计值，热度色与净买卖压力按这两个单档量算。 */
  bidLevel: number | null
  askLevel: number | null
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
  /** 折叠空档或双边并列时，调用方只要求这些档位。普通 DOM 不传，仍按连续价格画。 */
  indices?: readonly number[]
  /** 我们自己的挂单按档位归好的（dom-orders.ts 的 mineByIndex）；没给就没有。 */
  mine?: ReadonlyMap<number, MineCell>
  /** 买单、卖单两列写单档还是累计，默认单档。 */
  totalColumn?: boolean
  depth?: DepthMode
}

/**
 * 累计：买盘从买一往下、卖盘从卖一往上，每一档写「从最优价到这一档（含）一共多少」。传进来的是已折成显示单位
 * （币或美元）的单档量。最优价到最外一档之间没挂单的档沿用里面一档的累计值，让量条连成一片；
 * 最优价以内和最外一档以外是空的（null）。
 */
export function cumulate(
  levels: ReadonlyMap<number, number>,
  side: 'bid' | 'ask',
): { get: (index: number) => number | null } {
  const indexes = [...levels.keys()].sort((a, b) => (side === 'bid' ? b - a : a - b))
  const totals: number[] = []
  let total = 0
  for (const index of indexes) {
    total += levels.get(index)!
    totals.push(total)
  }
  // 「在这一档里面（含）」的挂单档是排好序的前缀：二分找前缀有多长。
  const inside = (position: number, index: number) =>
    side === 'bid' ? indexes[position]! >= index : indexes[position]! <= index
  return {
    get(index) {
      let low = 0
      let high = indexes.length
      while (low < high) {
        const middle = (low + high) >> 1
        if (inside(middle, index)) low = middle + 1
        else high = middle
      }
      if (low === 0) return null
      const farthest = indexes[indexes.length - 1]!
      return (side === 'bid' ? index < farthest : index > farthest) ? null : totals[low - 1]!
    },
  }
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
  indices,
  mine,
  totalColumn = false,
  depth = 'single',
}: DomInput): DomRow[] {
  const bidLevels = groupSide(bids, tick, step, 'bid')
  const askLevels = groupSide(asks, tick, step, 'ask')
  // 先折成显示单位（美元按各档自己的价位折）再累计，不是按累计到的那一档的价位。
  const toUnits = (levels: ReadonlyMap<number, number>) => {
    const out = new Map<number, number>()
    for (const [index, amount] of levels) out.set(index, units === 'usd' ? amount * (index * step * tick) : amount)
    return out
  }
  const bidUnits = toUnits(bidLevels)
  const askUnits = toUnits(askLevels)
  const bidTotal = totalColumn || depth === 'cumulative' ? cumulate(bidUnits, 'bid') : null
  const askTotal = totalColumn || depth === 'cumulative' ? cumulate(askUnits, 'ask') : null
  const trades = tally.grouped(step)
  const changed = changes?.grouped(step, changeMode, units)
  const combined = changes?.combined(step, changeMode, units)
  const best = bestBidIndex(bidLevels)
  const usd = units === 'usd'
  const last = tally.last
  // 最新成交按主动方向归档，跟主动买卖列一样：买往上、卖往下。
  const lastIndex = last && (last.side === 'buy' ? askBucket(last.ticks, step) : bidBucket(last.ticks, step))
  const rows: DomRow[] = []
  for (let offset = 0; offset < (indices?.length ?? count); offset += 1) {
    const index = indices?.[offset] ?? top - offset
    const price = index * step * tick
    const bidLevel = bidUnits.get(index) ?? null
    const askLevel = askUnits.get(index) ?? null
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
    const cell = combined?.get(index)
    const cellChange = cell && cell.change !== 0 ? cell.change : null
    const cellTraded = cell && cell.traded > 0 ? cell.traded : null
    rows.push({
      index,
      price,
      bid: depth === 'cumulative' && bidTotal ? bidTotal.get(index) : bidLevel,
      ask: depth === 'cumulative' && askTotal ? askTotal.get(index) : askLevel,
      ...(totalColumn ? { total: bidTotal?.get(index) ?? askTotal?.get(index) ?? null } : {}),
      bidLevel,
      askLevel,
      buys: buys > 0 ? buys : null,
      sells: sells > 0 ? sells : null,
      volume: buys + sells > 0 ? buys + sells : null,
      inside: placed('inside'),
      above: placed('above'),
      below: placed('below'),
      delta: traded && traded.buy + traded.sell > 0 ? (traded.buy - traded.sell) / (traded.buy + traded.sell) : null,
      last: last && lastIndex === index ? { amount: usd ? last.quote : last.amount, side: last.side } : null,
      change: change === undefined || change === 0 ? null : change,
      combined: cellChange === null && cellTraded === null ? null : { change: cellChange, traded: cellTraded },
      mine: mine?.get(index) ?? null,
      best: index === best,
    })
  }
  return rows
}

/**
 * 净买卖压力：当前画出来的那些档里买单量合计与卖单量合计，按显示单位（币或美元）算；
 * 不看累计、不另设百分比窗口（2026-11-14 实现决定，#882）。画出来的档里一边都没有挂单返回 null。
 * 吃的是 domRows 已经合并好的行，不再自己合并一遍。返回买量占比（0–1）。
 */
export function depthPressure(rows: readonly DomRow[]): { buy: number; sell: number; share: number } | null {
  let buy = 0
  let sell = 0
  for (const row of rows) {
    buy += row.bidLevel ?? 0
    sell += row.askLevel ?? 0
  }
  return buy + sell > 0 ? { buy, sell, share: buy / (buy + sell) } : null
}

/** 中间价：最优买与最优卖的平均；缺一边是 null。 */
export const midPrice = (bid: number | null, ask: number | null): number | null =>
  bid === null || ask === null ? null : (bid + ask) / 2

/** 某个价位距中间价的百分比（带符号）；没有中间价是 null。 */
export const distanceFromMid = (price: number, mid: number | null): number | null =>
  mid === null || mid <= 0 ? null : ((price - mid) / mid) * 100

/** 「+0.42%」：带符号、两位小数；四舍五入成 0 就不带符号（不写 −0.00%）。 */
export function formatDistance(percent: number): string {
  const rounded = Math.round(percent * 100) / 100
  return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded).toFixed(2)}%`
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
