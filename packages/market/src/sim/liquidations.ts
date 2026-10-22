// SPDX-License-Identifier: AGPL-3.0-only
import type { Liquidation } from '@katanaview/chart/datafeed'
import {
  MINUTE,
  SECONDS,
  SIM_EPOCH,
  minuteDetail,
  minuteIndex,
  priceAt,
  round,
  type MinuteDetail,
  type SimInstrument,
} from './minute'
import { minuteRandom } from './path'

// 模拟强平：只有永续有。每一秒是种子 + 秒序号的纯函数（跟逐笔一样，算一秒不用先算上一秒）。
// - 价格走得越急强平越多：这一秒的笔数是泊松分布，均值 BASE + SURGE·max(0, |z| − 1)²，再乘这一分钟走得急不急
//   （z 是这一秒的价格变动，以每秒的波动为单位）。平静时平均半分钟一笔，急跌急涨时一秒几笔。
// - 方向：往下走时多半是多头被强平（强平单卖出，side sell），往上走时多半是空头被强平（buy），走得不明显时一半一半。
//   走向看这一分钟的涨跌加上这一秒的一半（连环强平顺着一段行情来，不只看一秒）。
// - 价格：多头强平在这一秒开收里低的那个，空头强平在高的那个。
// - 数量：帕累托分布（重尾），以「一笔成交的平均量」的 MIN_SHARE 为下限，封顶 CAP 倍。SIM1 上多数几百美元，偶尔几万。

const BASE = 0.03
const SURGE = 0.6
/** 一秒最多几笔。 */
const MAX_PER_SECOND = 20
/** 走得明显（走向的绝对值超过它）时顺着走向的那一边占的比例。 */
const LEAN_FROM = 0.3
const LEAN = 0.9
const MIN_SHARE = 0.05
const TAIL = 1.2
const CAP = 400

/** 第 i 秒（0–59）的强平，按时间升序；不是永续时没有。 */
export function secondLiquidations(instrument: SimInstrument, detail: MinuteDetail, i: number): Liquidation[] {
  if (instrument.product !== 'perp') return []
  const { sim: spec, precision } = instrument
  const random = minuteRandom(spec.seed, detail.minute, 400 + i)
  const z = (detail.path[i + 1] - detail.path[i]) * Math.sqrt(SECONDS)
  const minuteMove = detail.path[SECONDS] - detail.path[0]
  const trend = minuteMove + z / 2
  const mean = (BASE + SURGE * Math.max(0, Math.abs(z) - 1) ** 2) * (1 + Math.max(0, Math.abs(minuteMove) - 1))
  // 泊松分布按累积概率反查。
  const u = random()
  let count = 0
  let p = Math.exp(-mean)
  let cumulative = p
  while (u > cumulative && count < MAX_PER_SECOND) {
    count += 1
    p *= mean / count
    cumulative += p
  }
  if (count === 0) return []
  const start = SIM_EPOCH + detail.minute * MINUTE + i * 1000
  const low = round(priceAt(spec, Math.min(detail.path[i], detail.path[i + 1])), precision)
  const high = round(priceAt(spec, Math.max(detail.path[i], detail.path[i + 1])), precision)
  const typical = spec.volume / SECONDS / spec.trades
  const times = Array.from({ length: count }, () => Math.floor(random() * 1000)).sort((a, b) => a - b)
  return times.map((ms, k): Liquidation => {
    const longs = Math.abs(trend) < LEAN_FROM ? random() < 0.5 : random() < (trend < 0 ? LEAN : 1 - LEAN)
    const amount = typical * MIN_SHARE * Math.min(CAP, (1 - random()) ** (-1 / TAIL))
    return { id: `L${start}-${k}`, time: start + ms, price: longs ? low : high, amount, side: longs ? 'sell' : 'buy' }
  })
}

export type SimLiquidationsRequest = { start?: number; end?: number; limit: number; now: number }

/** 升序返回时间在 [start, end]（end 不传就是 now）里最近的 limit 笔；起点之前、now 之后没有，不是永续时没有。 */
export function simLiquidations(
  instrument: SimInstrument,
  { start, end, limit, now }: SimLiquidationsRequest,
): Liquidation[] {
  if (instrument.product !== 'perp') return []
  const upper = Math.min(end ?? now, now)
  const lower = Math.max(start ?? SIM_EPOCH, SIM_EPOCH)
  const chunks: Liquidation[][] = []
  let count = 0
  let detail: MinuteDetail | null = null
  for (
    let second = Math.floor(upper / 1000) * 1000;
    second >= Math.floor(lower / 1000) * 1000 && count < limit;
    second -= 1000
  ) {
    const minute = minuteIndex(second)
    if (detail?.minute !== minute) detail = minuteDetail(instrument.sim, minute)
    const items = secondLiquidations(instrument, detail, (second - SIM_EPOCH - minute * MINUTE) / 1000).filter(
      (item) => item.time >= lower && item.time <= upper,
    )
    chunks.push(items)
    count += items.length
  }
  const out = chunks.reverse().flat()
  return out.length > limit ? out.slice(out.length - limit) : out
}
