import type { Bar } from '@katanaview/chart'
import type { Quote24h } from '../instruments'
import { bucketEnd, bucketStart, combineBars, type BucketRule } from '../resample'
import { MINUTE, SECONDS, SIM_EPOCH, minuteIndex, minuteVolume, priceAt, round, secondVolumes, type SimInstrument, type SimSpec } from './minute'
import { minuteExtremes, minuteNodes, secondPath } from './path'

// 模拟市场：只给开发与测试用（决策记录 0009）。价格路径见 path.ts；这里把路径变成 K 线与成交量。
// - 1 分钟 K 线：开收是分钟节点，高低按布朗桥极值抽；1 秒 K 线是拉伸到同样高低的秒点；更大的周期由分钟合成。
//   所以各周期的开收高低都对得上。
// - 成交量：每分钟一个量，跟这一分钟的价格变动与时段挂钩；要秒级时按秒拆开，加起来正好是分钟的量。
// - 历史从 SIM_EPOCH 开始，之前没有数据。路径是确定的：刷新页面、重跑测试，同一时间的数都一样；实时那一根随时钟往前走。

const DAY = 86_400_000

const simInstrument = (base: string, product: 'spot' | 'perp', precision: number, sim: SimSpec): SimInstrument => {
  const symbol = `${base}USDT`
  const code = product === 'perp' ? `${symbol}.P` : symbol
  return { ref: `${code}@sim`, code, symbol, venue: 'sim', category: 'crypto', product, base, quote: 'USDT', precision, sim }
}

/** 代码写明是模拟的；价位与精度各不相同，用来看不同量级下的显示。 */
export const SIM_INSTRUMENTS: readonly SimInstrument[] = [
  simInstrument('SIM1', 'perp', 1, { price: 60000, volatility: 0.55, volume: 12, seed: 0x51a1 }),
  simInstrument('SIM2', 'perp', 2, { price: 3000, volatility: 0.7, volume: 150, seed: 0x51a2 }),
  simInstrument('SIM3', 'spot', 3, { price: 150, volatility: 0.9, volume: 2500, seed: 0x51a3 }),
  simInstrument('SIM4', 'spot', 5, { price: 0.5, volatility: 1.1, volume: 400_000, seed: 0x51a4 }),
]

export const simInstrumentByRef = (ref: string): SimInstrument | undefined => SIM_INSTRUMENTS.find((item) => item.ref === ref)

type Frame = { kind: 'seconds' } | BucketRule
const minutes = (size: number): Frame => ({ kind: 'minutes', size })
const FRAMES: Record<string, Frame> = {
  S1: { kind: 'seconds' },
  M1: minutes(1), M2: minutes(2), M3: minutes(3), M5: minutes(5), M10: minutes(10), M15: minutes(15), M30: minutes(30), M45: minutes(45),
  H1: minutes(60), H2: minutes(120), H4: minutes(240), H6: minutes(360), H8: minutes(480), H12: minutes(720),
  D: minutes(1440), D3: minutes(4320), W: { kind: 'weeks' },
  MN: { kind: 'months', size: 1 }, MN3: { kind: 'months', size: 3 }, Y: { kind: 'months', size: 12 },
}

export const simTimeframes = (): readonly string[] => Object.keys(FRAMES)

/**
 * [from, to) 里每一分钟的 K 线（分钟开始时间 < now 的才有）。正在走的那一分钟只算到 now 所在的秒。
 * from、to 都应对齐到分钟。
 */
function minuteBars(instrument: SimInstrument, from: number, to: number, now: number): Bar[] {
  const { sim: spec, precision } = instrument
  const first = minuteIndex(Math.max(from, SIM_EPOCH))
  const last = Math.min(minuteIndex(to - 1), minuteIndex(now))
  if (last < first) return []
  const nodes = minuteNodes(spec.seed, first, last + 1)
  const path = new Float64Array(SECONDS + 1)
  const out: Bar[] = []
  for (let minute = first; minute <= last; minute += 1) {
    const time = SIM_EPOCH + minute * MINUTE
    const v0 = nodes[minute - first]
    const v1 = nodes[minute - first + 1]
    const total = minuteVolume(spec, minute, v0, v1)
    // 到 now 为止走完了几秒；整分钟走完就是 60。整分钟不用走秒点：首尾是节点，高低直接抽。
    const upto = Math.min(SECONDS, Math.floor((now - time) / 1000))
    let close = v1
    let { high, low } = minuteExtremes(spec.seed, minute, v0, v1)
    let volume = total.volume
    let buy = total.buy
    if (upto < SECONDS) {
      secondPath(spec.seed, minute, v0, v1, path)
      const split = secondVolumes(spec, minute, path, total)
      close = path[upto]
      high = -Infinity
      low = Infinity
      volume = 0
      buy = 0
      for (let i = 0; i <= upto; i += 1) {
        high = Math.max(high, path[i])
        low = Math.min(low, path[i])
        if (i < upto) {
          volume += split.volume[i]
          buy += split.buy[i]
        }
      }
    }
    out.push({
      time,
      open: round(priceAt(spec, v0), precision),
      high: round(priceAt(spec, high), precision),
      low: round(priceAt(spec, low), precision),
      close: round(priceAt(spec, close), precision),
      volume,
      buyVolume: buy,
    })
  }
  return out
}

/** 已经走完的整天合成一根，缓存起来：日线以上的周期一次要几百天，每天只算一次。 */
const dayCache = new Map<string, Bar>()
const DAY_CACHE_LIMIT = 20_000

function dayBar(instrument: SimInstrument, dayStart: number): Bar {
  const key = `${instrument.ref}:${dayStart}`
  let bar = dayCache.get(key)
  if (!bar) {
    bar = combineBars(dayStart, minuteBars(instrument, dayStart, dayStart + DAY, Infinity))
    if (dayCache.size >= DAY_CACHE_LIMIT) dayCache.delete(dayCache.keys().next().value!)
    dayCache.set(key, bar)
  }
  return bar
}

/** [from, to) 合成一根，时间记为 from；整天且已走完的部分用日缓存。没有数据返回 null。 */
function rangeBar(instrument: SimInstrument, from: number, to: number, now: number): Bar | null {
  const parts: Bar[] = []
  let time = Math.max(from, SIM_EPOCH)
  while (time < to && time <= now) {
    const dayStart = Math.floor(time / DAY) * DAY
    const dayEnd = dayStart + DAY
    if (time === dayStart && dayEnd <= to && dayEnd <= now) {
      parts.push(dayBar(instrument, dayStart))
      time = dayEnd
      continue
    }
    const stop = Math.min(dayEnd, to)
    parts.push(...minuteBars(instrument, time, stop, now))
    time = stop
  }
  return parts.length ? combineBars(from, parts) : null
}

/** [from, to) 里每一秒的 K 线（秒开始时间 < now 的才有）。 */
function secondBars(instrument: SimInstrument, from: number, to: number, now: number): Bar[] {
  const { sim: spec, precision } = instrument
  const out: Bar[] = []
  const firstMinute = minuteIndex(Math.max(from, SIM_EPOCH))
  const lastMinute = minuteIndex(Math.min(to - 1, now))
  if (lastMinute < firstMinute) return out
  const nodes = minuteNodes(spec.seed, firstMinute, lastMinute + 1)
  const path = new Float64Array(SECONDS + 1)
  for (let minute = firstMinute; minute <= lastMinute; minute += 1) {
    const v0 = nodes[minute - firstMinute]
    const v1 = nodes[minute - firstMinute + 1]
    secondPath(spec.seed, minute, v0, v1, path)
    const split = secondVolumes(spec, minute, path, minuteVolume(spec, minute, v0, v1))
    const minuteTime = SIM_EPOCH + minute * MINUTE
    for (let i = 0; i < SECONDS; i += 1) {
      const time = minuteTime + i * 1000
      if (time < from || time >= to || time > now) continue
      const a = priceAt(spec, path[i])
      const b = priceAt(spec, path[i + 1])
      // 正在走的那一秒还没收：只有开盘价。
      const live = time + 1000 > now
      out.push({
        time,
        open: round(a, precision),
        high: round(live ? a : Math.max(a, b), precision),
        low: round(live ? a : Math.min(a, b), precision),
        close: round(live ? a : b, precision),
        volume: live ? 0 : split.volume[i],
        buyVolume: live ? 0 : split.buy[i],
      })
    }
  }
  return out
}

function frameOf(timeframe: string): Frame {
  const frame = FRAMES[timeframe]
  if (!frame) throw new Error(`模拟行情不提供这个周期：${timeframe}`)
  return frame
}

export type SimBarsRequest = { end?: number; limit: number; now: number }

/** 升序返回开盘时间 ≤ end（不传就是 now）的最近 limit 根；起点之前没有数据。 */
export function simBars(instrument: SimInstrument, timeframe: string, { end, limit, now }: SimBarsRequest): Bar[] {
  const frame = frameOf(timeframe)
  const upper = Math.min(end ?? now, now)
  if (upper < SIM_EPOCH || limit <= 0) return []
  if (frame.kind === 'seconds') {
    const last = Math.floor(upper / 1000) * 1000
    return secondBars(instrument, Math.max(SIM_EPOCH, last - (limit - 1) * 1000), last + 1000, now)
  }
  const starts: number[] = []
  for (let start = bucketStart(upper, frame); starts.length < limit && start >= SIM_EPOCH; start = bucketStart(start - 1, frame)) starts.push(start)
  starts.reverse()
  const out: Bar[] = []
  for (const start of starts) {
    const bar = rangeBar(instrument, start, bucketEnd(start, frame), now)
    if (bar) out.push(bar)
  }
  return out
}

/** now 所在的那一根（实时更新用）。 */
export function simLiveBar(instrument: SimInstrument, timeframe: string, now: number): Bar | null {
  return simBars(instrument, timeframe, { limit: 1, now })[0] ?? null
}

/** 24 小时行情：最新价、24 小时涨跌、24 小时成交额。 */
export function simQuote(instrument: SimInstrument, now: number): Quote24h | null {
  const day = rangeBar(instrument, Math.floor((now - DAY) / MINUTE) * MINUTE, now + 1, now)
  if (!day) return null
  return { last: day.close, changePercent: ((day.close - day.open) / day.open) * 100, quoteVolume: day.volume * (day.open + day.close) / 2 }
}
