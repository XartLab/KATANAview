import type { Trade } from '@katanaview/chart'
import { MINUTE, SECONDS, SIM_EPOCH, minuteDetail, minuteIndex, priceAt, round, type MinuteDetail, type SimInstrument } from './minute'
import { minuteRandom } from './path'

// 模拟逐笔：把每一秒的量拆成多笔成交，走在同一条价格路径上。
// - 第一笔在这一秒的开头、价格是这一秒的开盘价，最后一笔是收盘价，中间的落在两者之间：合起来正好是这一秒的 1 秒 K 线。
// - 中间的价格沿一条首尾固定的小布朗桥走；主动买按卖一成交、主动卖按买一成交，所以买价取整到上一个价位、卖价取整到下一个。
// - 笔数跟着这一秒的量走；每笔的量是对数正态（有大有小），买卖两边分别正好凑满这一秒的主动买量与主动卖量；大单另算一笔。

/** 一秒最多几笔（峰值约 200 笔/秒是 KATANAview DOM 规格里的上限，这里留一点余量）。 */
const MAX_PER_SECOND = 300

function gauss(random: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
}

/** 第 i 秒（0–59）的全部成交，按时间升序。 */
export function secondTrades(instrument: SimInstrument, detail: MinuteDetail, i: number): Trade[] {
  const { sim: spec, precision } = instrument
  const random = minuteRandom(spec.seed, detail.minute, 100 + i)
  const start = SIM_EPOCH + detail.minute * MINUTE + i * 1000
  const v0 = detail.path[i]
  const v1 = detail.path[i + 1]
  const open = round(priceAt(spec, v0), precision)
  const close = round(priceAt(spec, v1), precision)
  const low = Math.min(open, close)
  const high = Math.max(open, close)
  const tick = 10 ** -precision

  const whale = detail.whale[i]
  const buyBase = detail.buy[i] - Math.max(0, whale)
  const sellBase = detail.volume[i] - detail.buy[i] + Math.min(0, whale)
  const regular = (detail.volume[i] - Math.abs(whale)) / (spec.volume / SECONDS)
  const minimum = whale === 0 ? 2 : 3
  const count = Math.max(minimum, Math.min(MAX_PER_SECOND, Math.round(spec.trades * regular * (0.6 + 0.8 * random()))))

  // 时间：第一笔在第 0 毫秒，其余在 1–999 毫秒里随机、排好序。
  const times = [0]
  for (let k = 1; k < count; k += 1) times.push(1 + Math.floor(random() * 999))
  times.sort((a, b) => a - b)

  // 价格：沿首尾固定的布朗桥（一秒的方差是 1/60，单位同路径值），夹在开收之间。
  const walk = new Float64Array(count)
  for (let k = 1; k < count; k += 1) walk[k] = walk[k - 1] + gauss(random) * Math.sqrt((times[k] - times[k - 1]) / 1000 / SECONDS)
  const end = walk[count - 1] + gauss(random) * Math.sqrt((1000 - times[count - 1]) / 1000 / SECONDS)
  const values = walk.map((value, k) => {
    const t = times[k] / 1000
    return v0 + value - t * end + t * (v1 - v0)
  })

  // 方向：大单一笔，其余按主动买卖量的比例抽；有量的一边至少一笔。
  const whaleAt = whale === 0 ? -1 : Math.floor(random() * count)
  const sides: ('buy' | 'sell')[] = []
  const share = buyBase / (buyBase + sellBase)
  for (let k = 0; k < count; k += 1) sides.push(k === whaleAt ? (whale > 0 ? 'buy' : 'sell') : random() < share ? 'buy' : 'sell')
  for (const side of ['buy', 'sell'] as const) {
    const base = side === 'buy' ? buyBase : sellBase
    if (base <= 0 || sides.some((value, k) => value === side && k !== whaleAt)) continue
    const k = whaleAt === 0 ? 1 : 0
    sides[k] = side
  }

  // 量：对数正态权重，两边分别凑满。
  const weights = new Float64Array(count)
  let buyWeight = 0
  let sellWeight = 0
  for (let k = 0; k < count; k += 1) {
    if (k === whaleAt) continue
    weights[k] = Math.exp(gauss(random))
    if (sides[k] === 'buy') buyWeight += weights[k]
    else sellWeight += weights[k]
  }

  const out: Trade[] = []
  for (let k = 0; k < count; k += 1) {
    const side = sides[k]
    let price: number
    if (k === 0) price = open
    else if (k === count - 1) price = close
    else {
      const raw = priceAt(spec, values[k]) / tick
      price = Math.min(high, Math.max(low, round((side === 'buy' ? Math.ceil(raw - 1e-9) : Math.floor(raw + 1e-9)) * tick, precision)))
    }
    const amount = k === whaleAt ? Math.abs(whale) : (weights[k] * (side === 'buy' ? buyBase : sellBase)) / (side === 'buy' ? buyWeight : sellWeight)
    out.push({ id: `${start}-${k}`, time: start + times[k], price, amount, side })
  }
  return out
}

export type SimTradesRequest = { start?: number; end?: number; limit: number; now: number }

/** 升序返回时间在 [start, end]（end 不传就是 now）里最近的 limit 笔；起点之前、now 之后没有。 */
export function simTrades(instrument: SimInstrument, { start, end, limit, now }: SimTradesRequest): Trade[] {
  const upper = Math.min(end ?? now, now)
  const lower = Math.max(start ?? SIM_EPOCH, SIM_EPOCH)
  const chunks: Trade[][] = []
  let count = 0
  let detail: MinuteDetail | null = null
  for (let second = Math.floor(upper / 1000) * 1000; second >= Math.floor(lower / 1000) * 1000 && count < limit; second -= 1000) {
    const minute = minuteIndex(second)
    if (detail?.minute !== minute) detail = minuteDetail(instrument.sim, minute)
    const trades = secondTrades(instrument, detail, (second - SIM_EPOCH - minute * MINUTE) / 1000).filter((trade) => trade.time >= lower && trade.time <= upper)
    chunks.push(trades)
    count += trades.length
  }
  const out = chunks.reverse().flat()
  return out.length > limit ? out.slice(out.length - limit) : out
}
