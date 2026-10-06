import type { Bar, Datafeed } from '@katanaview/chart'
import type { Instrument, Quote24h } from '../instruments'
import type { SimInstrument } from './minute'
import { SIM_INSTRUMENTS, simBars, simInstrumentByRef, simLiveBar, simQuote } from './sim-market'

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

/** 实时那一根多久重算一次。路径按秒走，这里比一秒勤一点，秒一变就能推出去。 */
const LIVE_TICK_MS = 250

function resolve(ref: string): SimInstrument {
  const instrument = simInstrumentByRef(ref)
  if (!instrument) throw new Error(`不是模拟品种：${ref}`)
  return instrument
}

const sameBar = (a: Bar, b: Bar) =>
  a.time === b.time && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close && a.volume === b.volume

export function createSimFeed(clock: SimClock = realClock): Datafeed {
  return {
    async getBars({ symbol, interval, end, limit, signal }) {
      signal.throwIfAborted()
      return simBars(resolve(symbol), interval, { end, limit, now: clock.now() })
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
