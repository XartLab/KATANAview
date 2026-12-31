// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Bar,
  Datafeed,
  DepthLevel,
  DepthSnapshot,
  DepthUpdate,
  OrderEvent,
  Trade,
} from '@katanaview/chart/datafeed'
import { contractSize, type Instrument, type Quote24h } from '../instruments'
import { hasSessions } from './ashare'
import { SimOrderQueue } from './live-orders'
import type { MatchingBook as MatchBook } from '../wire/source'
import { simDepth } from './depth'
import { simLiquidations } from './liquidations'
import { MINUTE, SIM_EPOCH, type SimInstrument } from './minute'
import { simOrderEvents } from './orders'
import { SIM_INSTRUMENTS, simBars, simInstrumentByRef, simLiveBar, simQuote } from './sim-market'
import { simTrades } from './trades'
import { addVolumeAtPrice, volumeRows, type PriceTally } from './volume-at-price'

// 模拟市场的数据源：按图表包的 Datafeed 接口实现，跟以后的正式数据源可以互换。时钟可注入，测试用固定时间。

export type SimClock = {
  now(): number
  /** 每 ms 毫秒调一次 tick，返回停止函数。 */
  every(ms: number, tick: () => void): () => void
}

const realClock: SimClock = {
  now: () => Date.now(),
  every: (ms, tick) => {
    const id = setInterval(tick, ms)
    return () => clearInterval(id)
  },
}

/** 实时那一根多久重算一次。 */
const LIVE_TICK_MS = 250
/**
 * 逐笔、强平一次最多补推多久的：时钟一下跳得很远（回放一步一个回放周期，日线图一步一天）时，只推最近这一段，
 * 免得一次算出几十万笔卡住（模拟成交约每秒 40 笔，一小时 16 万笔算一次要一秒多，2026-10-12 量）。
 */
const STREAM_CATCHUP_MS = 10 * MINUTE
/** 一次最多补推多少根（时钟一下跳得很远时，只推最近的这些）。 */
const BAR_CATCHUP = 2000
/** 逐笔与盘口多久推一次：盘口照 KATANAview DOM 规格的 100ms，逐笔跟它一样勤，Tape 才连贯。 */
const STREAM_TICK_MS = 100
/**
 * 盘口历史不给 depth 时每侧几个桶。OpenMarket 的 maxDepth 默认 3500，但模拟盘口每侧本来最多 4000 个价位、离得远的大多是空的；
 * 400 个桶不合并时是 SIM1 最优价两边各 40 美元。要算的价位数是 depth × group（不超过整本的范围）：不合并时一本约 0.5 毫秒，
 * 900 本约 0.5 秒；按 1 美元合并（SIM1 是 10 个价位）就覆盖了整本，一本约 3.5 毫秒，900 本约 3 秒（2026-10-07，开发机）。
 */
const DEPTH_HISTORY_LEVELS = 400
/** 长查询分段算，段与段之间让出主线程：界面不卡，取消也来得及生效。 */
const DEPTH_HISTORY_BATCH = 50
const VOLUME_BATCH_MS = 60 * MINUTE

function resolve(ref: string): SimInstrument {
  const instrument = simInstrumentByRef(ref)
  if (!instrument) throw new Error(`不是模拟品种：${ref}`)
  return instrument
}

/** 价格桶换成几个最小价位，至少一个。 */
const groupTicks = (instrument: SimInstrument, group: number | undefined) =>
  group === undefined ? 1 : Math.max(1, Math.round(group / instrument.tickSize))

const yieldToEvents = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const sameBar = (a: Bar, b: Bar) =>
  a.time === b.time &&
  a.open === b.open &&
  a.high === b.high &&
  a.low === b.low &&
  a.close === b.close &&
  a.volume === b.volume

/** 前后两本盘口的一侧：变了量的、新出现的，加上没了的（量记 0）。 */
function diffSide(before: Map<number, number>, after: readonly DepthLevel[]): DepthLevel[] {
  const out: DepthLevel[] = []
  const seen = new Set<number>()
  for (const level of after) {
    seen.add(level.price)
    if (before.get(level.price) !== level.amount) out.push(level)
  }
  for (const price of before.keys()) if (!seen.has(price)) out.push({ price, amount: 0 })
  return out
}

const sideMap = (levels: readonly DepthLevel[]) => new Map(levels.map((level) => [level.price, level.amount]))

// 盘口订阅只读。模拟场所和所有窗口共用同一时钟，每个模拟账户有独立的外部流动性副本。
function accountBooks(clock: SimClock) {
  const symbol = 'SIM1USDT-PERP.SIM'
  const instrument = resolve(symbol)
  type Listener = (update: DepthUpdate) => void
  type Entry = { queue: SimOrderQueue; listeners: Set<Listener>; events: OrderEvent[] }
  const books = new Map<string, Entry>()
  let sent = 0
  let previous: ReturnType<typeof simDepth>
  let stop: (() => void) | undefined
  type Resting = () => Map<string, Parameters<MatchBook['match']>[1]>
  let resting: Resting | undefined
  let execute: ((trade: Trade, match: MatchBook) => void) | undefined
  const ensure = (account: string) => {
    let entry = books.get(account)
    if (!entry) {
      entry = { queue: new SimOrderQueue(), listeners: new Set(), events: [] }
      entry.queue.depth({ time: sent, snapshot: true, ...previous })
      books.set(account, entry)
    }
    return entry
  }
  const prune = () => {
    for (const [account, entry] of books) if (!entry.listeners.size && !entry.queue.working) books.delete(account)
    if (!books.size && !execute) {
      stop?.()
      stop = undefined
    }
  }
  const start = () => {
    if (stop) return
    sent = Math.floor(clock.now())
    previous = simDepth(instrument, sent)
    stop = clock.every(STREAM_TICK_MS, () => {
      const now = Math.floor(clock.now())
      if (now <= sent) return
      const trades = simTrades(instrument, {
        start: Math.max(sent + 1, now - STREAM_CATCHUP_MS),
        end: now,
        now,
        limit: Infinity,
      })
      for (const trade of trades) {
        const seen = new Set<string>()
        execute?.(trade, {
          sweep(account, side, limit, qty, fill) {
            const { queue, events } = ensure(account)
            events.push(...queue.sweep(side, limit, qty, trade.time, fill))
          },
          match(account, limits, available, fill) {
            if (seen.has(account)) return
            seen.add(account)
            if (!limits.length && !books.has(account)) return
            const { queue, events } = ensure(account)
            events.push(...queue.sync(limits, trade.time), ...queue.trades([{ ...trade, amount: available }], fill))
          },
        })
        for (const [account, { queue, events }] of books)
          if (!seen.has(account)) {
            if (queue.working) events.push(...queue.sync([], trade.time))
            events.push(...queue.trades([trade], () => 0))
          }
      }
      // 无逐笔的时段也提交挂撤与改价。读事务完成后的场所状态，回滚的委托不会入簿。
      if (resting) {
        const live = resting()
        for (const account of live.keys()) ensure(account)
        for (const [account, { queue, events }] of books) events.push(...queue.sync(live.get(account) ?? [], now))
      }
      sent = now
      const next = simDepth(instrument, now)
      const delta = {
        time: now,
        snapshot: false,
        bids: diffSide(sideMap(previous.bids), next.bids),
        asks: diffSide(sideMap(previous.asks), next.asks),
      }
      previous = next
      for (const entry of books.values()) {
        const events = entry.events
        entry.events = []
        events.push(...entry.queue.depth(delta))
        if (events.length && entry.listeners.size) {
          const update = entry.queue.update(now, events)
          for (const listener of entry.listeners) listener(update)
        }
      }
      prune()
    })
  }
  return {
    paperBook: {
      routeDepth(ref: string, venue: string, time: number) {
        const asset = simInstrumentByRef(ref)
        if (!asset || asset.product !== 'spot' || asset.category === 'stocks') return null
        // 同一条标的价格路径，各模拟场所用各自的流动性种子，不复制同一份可成交量。
        const seed = Array.from(venue).reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0, asset.sim.seed)
        const book = simDepth(asset, time, 1, 32, { ...asset, sim: { ...asset.sim, seed } })
        return {
          ...book,
          source: asset.venue + '/' + (seed >>> 0).toString(16),
          time,
          instrument: asset.ref,
          base: asset.base,
          quote: asset.quote,
          contractSize: contractSize(asset),
        }
      },
      symbol,
      quote(account: string) {
        const { queue } = ensure(account)
        return { bid: queue.best('buy'), ask: queue.best('sell') }
      },
      subscribe(onTrade: (trade: Trade, match: MatchBook) => void, readOrders?: Resting) {
        if (execute) throw new Error('Duplicate paper tape')
        resting = readOrders
        execute = onTrade
        start()
        return () => {
          resting = undefined
          execute = undefined
          prune()
        }
      },
    },
    watch(account: string, onDepth: Listener) {
      start()
      const entry = ensure(account)
      entry.listeners.add(onDepth)
      onDepth(entry.queue.update(sent))
      return () => {
        entry.listeners.delete(onDepth)
        prune()
      }
    },
  }
}

export function createSimFeed(
  clock: SimClock = realClock,
): Datafeed & { paperBook: ReturnType<typeof accountBooks>['paperBook'] } {
  const accounts = accountBooks(clock)
  return {
    paperBook: accounts.paperBook,
    async getBars({ symbol, interval, start, end, limit, signal }) {
      signal.throwIfAborted()
      return simBars(resolve(symbol), interval, { start, end, limit, now: clock.now() })
    },
    subscribeBars({ symbol, interval }, onBar, onStatus) {
      const instrument = resolve(symbol)
      let last: Bar | null = null
      const tick = () => {
        const now = clock.now()
        // 上次那一根起到现在的柱都推：时钟一下走过好几根（回放一步一个回放周期、速度快时一次走好几步）时，中间的不能漏；
        // 实时行情里就是正在走的那一根（跨过整点时多一根：上一根最后的样子）。
        const bars = last
          ? simBars(instrument, interval, { start: last.time, limit: BAR_CATCHUP, now })
          : [simLiveBar(instrument, interval, now)]
        for (const bar of bars) {
          if (!bar || (last && sameBar(last, bar))) continue
          last = bar
          onBar(bar)
        }
      }
      onStatus?.(true)
      tick()
      return clock.every(LIVE_TICK_MS, tick)
    },
    async getTrades({ symbol, start, end, limit, signal }) {
      signal.throwIfAborted()
      return simTrades(resolve(symbol), { start, end, limit, now: clock.now() })
    },
    // 与 simTrades 共用模拟起点和这条线路的时钟。可按需重建的覆盖范围与是否落盘无关。
    async getTradeCoverage({ symbol, start, end, signal }) {
      signal.throwIfAborted()
      const now = Math.floor(clock.now())
      if (
        !simInstrumentByRef(symbol) ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        !Number.isSafeInteger(now) ||
        now < SIM_EPOCH ||
        start > end ||
        end > now
      )
        return null
      return start < SIM_EPOCH
        ? { from: SIM_EPOCH, rest: 'end', gaps: [] }
        : { from: start, rest: 'complete', gaps: [] }
    },
    subscribeTrades({ symbol }, onTrades, onStatus) {
      const instrument = resolve(symbol)
      // 成交时间是整毫秒：每次推 (上次推到的时刻, 现在]，不重不漏。
      let sent = Math.floor(clock.now())
      onStatus?.(true)
      return clock.every(STREAM_TICK_MS, () => {
        const now = Math.floor(clock.now())
        if (now <= sent) return
        const trades = simTrades(instrument, {
          start: Math.max(sent + 1, now - STREAM_CATCHUP_MS),
          end: now,
          limit: Infinity,
          now,
        })
        sent = now
        if (trades.length) onTrades(trades)
      })
    },
    async getLiquidations({ symbol, start, end, limit, signal }) {
      signal.throwIfAborted()
      return simLiquidations(resolve(symbol), { start, end, limit, now: clock.now() })
    },
    subscribeLiquidations({ symbol }, onLiquidations, onStatus) {
      const instrument = resolve(symbol)
      // 跟逐笔一样：每次推 (上次推到的时刻, 现在]。
      let sent = Math.floor(clock.now())
      onStatus?.(true)
      return clock.every(STREAM_TICK_MS, () => {
        const now = Math.floor(clock.now())
        if (now <= sent) return
        const items = simLiquidations(instrument, {
          start: Math.max(sent + 1, now - STREAM_CATCHUP_MS),
          end: now,
          limit: Infinity,
          now,
        })
        sent = now
        if (items.length) onLiquidations(items)
      })
    },
    async getOrderEvents({ symbol, start, end, limit, signal }) {
      signal.throwIfAborted()
      const instrument = resolve(symbol)
      return hasSessions(instrument) ? simOrderEvents(instrument, { start, end, limit, now: clock.now() }) : []
    },
    subscribeOrderEvents({ symbol }, onEvents, onStatus) {
      const instrument = resolve(symbol)
      // 跟逐笔一样：每次推 (上次推到的时刻, 现在]。只有按交易所时段开市的品种（A 股）有逐笔委托。
      let sent = Math.floor(clock.now())
      onStatus?.(true)
      if (!hasSessions(instrument)) return () => {}
      return clock.every(STREAM_TICK_MS, () => {
        const now = Math.floor(clock.now())
        if (now <= sent) return
        const events = simOrderEvents(instrument, {
          start: Math.max(sent + 1, now - STREAM_CATCHUP_MS),
          end: now,
          limit: Infinity,
          now,
        })
        sent = now
        if (events.length) onEvents(events)
      })
    },
    subscribeDepth({ symbol, withOrders, paperAccount }, onDepth, onStatus) {
      if (withOrders && paperAccount && symbol === accounts.paperBook.symbol) {
        onStatus?.(true)
        return accounts.watch(paperAccount, onDepth)
      }
      const instrument = resolve(symbol)
      const first = clock.now()
      const book = simDepth(instrument, first)
      let bids = sideMap(book.bids)
      let asks = sideMap(book.asks)
      onStatus?.(true)
      const orders = withOrders && instrument.ref === 'SIM1USDT-PERP.SIM' ? new SimOrderQueue() : null
      let sent = Math.floor(first)
      const snapshot = { time: first, snapshot: true, ...book }
      onDepth(orders ? { ...snapshot, orderEvents: orders.depth(snapshot) } : snapshot)
      return clock.every(STREAM_TICK_MS, () => {
        const now = clock.now()
        const next = simDepth(instrument, now)
        const update = { time: now, snapshot: false, bids: diffSide(bids, next.bids), asks: diffSide(asks, next.asks) }
        bids = sideMap(next.bids)
        asks = sideMap(next.asks)
        if (orders) {
          const end = Math.floor(now)
          if (end - sent > STREAM_CATCHUP_MS || end < sent) {
            const reset = { time: now, snapshot: true, ...next }
            onDepth({ ...reset, orderEvents: orders.depth(reset) })
          } else {
            const trades = simTrades(instrument, { start: sent + 1, end, now, limit: Infinity })
            const orderEvents = orders.trades(trades).concat(orders.depth(update))
            if (orderEvents.length || update.bids.length || update.asks.length) onDepth({ ...update, orderEvents })
          }
          sent = end
        } else if (update.bids.length || update.asks.length) onDepth(update)
      })
    },
    async getDepthHistory({ symbol, start, end, step, group, depth = DEPTH_HISTORY_LEVELS, signal }) {
      signal.throwIfAborted()
      const instrument = resolve(symbol)
      if (!(step > 0)) throw new Error(`采样间隔要大于 0：${step}`)
      const ticks = groupTicks(instrument, group)
      const upper = Math.min(end, clock.now())
      const out: DepthSnapshot[] = []
      for (let index = 0; start + index * step <= upper; index += 1) {
        if (index > 0 && index % DEPTH_HISTORY_BATCH === 0) {
          await yieldToEvents()
          signal.throwIfAborted()
        }
        const time = start + index * step
        out.push({ time, ...simDepth(instrument, time, ticks, depth) })
      }
      return out
    },
    async getVolumeAtPrice({ symbol, start, end, group, signal }) {
      signal.throwIfAborted()
      const instrument = resolve(symbol)
      const ticks = groupTicks(instrument, group)
      const upper = Math.min(end, clock.now())
      const tally = new Map<number, PriceTally>()
      // 段按整点切开，整分钟的备忘才用得上。
      for (let from = Math.max(start, SIM_EPOCH); from <= upper;) {
        const to = Math.min(
          upper,
          Math.floor((from - SIM_EPOCH) / VOLUME_BATCH_MS + 1) * VOLUME_BATCH_MS + SIM_EPOCH - 1,
        )
        addVolumeAtPrice(instrument, from, to, ticks, tally)
        from = to + 1
        await yieldToEvents()
        signal.throwIfAborted()
      }
      return volumeRows(instrument, ticks, tally)
    },
  }
}

/** 实时行情多久推一次：照币安 24hr ticker 流的 1000ms。 */
const QUOTE_TICK_MS = 1000

/**
 * 实时的 24 小时行情（照 TradingView 数据源的 subscribeQuotes）：订阅时先推一次，之后每秒推一次这些品种的最新值。
 * 不是模拟品种的跳过。返回取消订阅函数。持仓量、资金费率模拟市场没有，不填。
 */
export function subscribeSimQuotes(
  refs: readonly string[],
  onQuotes: (quotes: Map<string, Quote24h>) => void,
  clock: SimClock = realClock,
): () => void {
  const instruments = refs.flatMap((ref) => simInstrumentByRef(ref) ?? [])
  const push = () => {
    const now = clock.now()
    const quotes = new Map<string, Quote24h>()
    for (const instrument of instruments) {
      const quote = simQuote(instrument, now)
      if (quote) quotes.set(instrument.ref, quote)
    }
    if (quotes.size) onQuotes(quotes)
  }
  if (instruments.length === 0) return () => {}
  push()
  return clock.every(QUOTE_TICK_MS, push)
}

/** 品种目录与 24 小时行情。 */
export function loadSimDirectory(clock: Pick<SimClock, 'now'> = realClock): {
  instruments: Instrument[]
  quotes: Map<string, Quote24h>
} {
  const now = clock.now()
  const quotes = new Map<string, Quote24h>()
  for (const instrument of SIM_INSTRUMENTS) {
    const quote = simQuote(instrument, now)
    if (quote) quotes.set(instrument.ref, quote)
  }
  return { instruments: SIM_INSTRUMENTS.map(({ sim: _sim, ...instrument }) => instrument), quotes }
}
