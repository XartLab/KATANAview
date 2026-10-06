import type { Bar, Datafeed, DepthLevel } from '@katanaview/chart'
import type { Instrument, Quote24h } from '../instruments'
import { simDepth } from './depth'
import type { SimInstrument } from './minute'
import { SIM_INSTRUMENTS, simBars, simInstrumentByRef, simLiveBar, simQuote } from './sim-market'
import { simTrades } from './trades'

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
/** 逐笔与盘口多久推一次：盘口照 KATANAview DOM 规格的 100ms，逐笔跟它一样勤，Tape 才连贯。 */
const STREAM_TICK_MS = 100

function resolve(ref: string): SimInstrument {
  const instrument = simInstrumentByRef(ref)
  if (!instrument) throw new Error(`不是模拟品种：${ref}`)
  return instrument
}

const sameBar = (a: Bar, b: Bar) =>
  a.time === b.time && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close && a.volume === b.volume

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

export function createSimFeed(clock: SimClock = realClock): Datafeed {
  return {
    async getBars({ symbol, interval, start, end, limit, signal }) {
      signal.throwIfAborted()
      return simBars(resolve(symbol), interval, { start, end, limit, now: clock.now() })
    },
    subscribeBars({ symbol, interval }, onBar, onStatus) {
      const instrument = resolve(symbol)
      let last: Bar | null = null
      const tick = () => {
        const bar = simLiveBar(instrument, interval, clock.now())
        if (!bar || (last && sameBar(last, bar))) return
        last = bar
        onBar(bar)
      }
      onStatus?.(true)
      tick()
      return clock.every(LIVE_TICK_MS, tick)
    },
    async getTrades({ symbol, start, end, limit, signal }) {
      signal.throwIfAborted()
      return simTrades(resolve(symbol), { start, end, limit, now: clock.now() })
    },
    subscribeTrades({ symbol }, onTrades, onStatus) {
      const instrument = resolve(symbol)
      // 成交时间是整毫秒：每次推 (上次推到的时刻, 现在]，不重不漏。
      let sent = Math.floor(clock.now())
      onStatus?.(true)
      return clock.every(STREAM_TICK_MS, () => {
        const now = Math.floor(clock.now())
        if (now <= sent) return
        const trades = simTrades(instrument, { start: sent + 1, end: now, limit: Infinity, now })
        sent = now
        if (trades.length) onTrades(trades)
      })
    },
    subscribeDepth({ symbol }, onDepth, onStatus) {
      const instrument = resolve(symbol)
      const first = clock.now()
      const book = simDepth(instrument, first)
      let bids = sideMap(book.bids)
      let asks = sideMap(book.asks)
      onStatus?.(true)
      onDepth({ time: first, snapshot: true, ...book })
      return clock.every(STREAM_TICK_MS, () => {
        const now = clock.now()
        const next = simDepth(instrument, now)
        const update = { time: now, snapshot: false, bids: diffSide(bids, next.bids), asks: diffSide(asks, next.asks) }
        bids = sideMap(next.bids)
        asks = sideMap(next.asks)
        if (update.bids.length || update.asks.length) onDepth(update)
      })
    },
  }
}

/** 品种目录与 24 小时行情。 */
export function loadSimDirectory(clock: Pick<SimClock, 'now'> = realClock): { instruments: Instrument[]; quotes: Map<string, Quote24h> } {
  const now = clock.now()
  const quotes = new Map<string, Quote24h>()
  for (const instrument of SIM_INSTRUMENTS) {
    const quote = simQuote(instrument, now)
    if (quote) quotes.set(instrument.ref, quote)
  }
  return { instruments: SIM_INSTRUMENTS.map(({ sim: _sim, ...instrument }) => instrument), quotes }
}
