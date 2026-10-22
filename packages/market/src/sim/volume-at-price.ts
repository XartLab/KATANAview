// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceVolume } from '@katanaview/chart/datafeed'
import { MINUTE, SIM_EPOCH, minuteDetail, minuteIndex, priceAt, type MinuteDetail, type SimInstrument } from './minute'
import { secondPrints } from './trades'

// 按价位汇总的成交：把逐笔一笔一笔加进价格桶（group 个最小价位一桶，按下沿），不拿 K 线去估，所以跟逐笔完全对得上。
// 现算一整天 SIM1（约 320 万笔）要 3.5–4 秒（2026-10-07 在开发机上量的；逐笔生成约 1 微秒一笔，省不下来）。
// 所以整分钟的成交按最小价位记一份累计（备忘），再查时直接合并这些分钟，只有两头不满一分钟的部分现算：同一天再查一次
// 约 0.1–0.2 秒。合并出来的仍是逐笔加出来的数，只是加的顺序不同（浮点末位可能不同）。

/** 一个价格桶的累计。 */
export type PriceTally = { volume: number; trades: number; buy: number; sell: number }

/** 备忘里存的价位总数上限：每个 32 字节，够 SIM1 一整天按最小价位记（约 88 万个）；超了先丢最早记的。 */
const MEMO_LIMIT = 1_200_000
/** 键是「品种:分钟」，值按价位升序，每个价位四个数：价位、笔数、主动买量、主动卖量。 */
const memo = new Map<string, Float64Array>()
let memoSize = 0

function addPrints(
  instrument: SimInstrument,
  detail: MinuteDetail,
  from: number,
  to: number,
  add: (tick: number, amount: number, buy: boolean) => void,
): void {
  const minuteStart = SIM_EPOCH + detail.minute * MINUTE
  const first = Math.max(0, Math.floor((from - minuteStart) / 1000))
  const last = Math.min(59, Math.floor((to - minuteStart) / 1000))
  for (let i = first; i <= last; i += 1) {
    const { start, times, sides, starts, prices, amounts } = secondPrints(instrument, detail, i)
    for (let e = 0; e < sides.length; e += 1) {
      const time = start + times[e]
      if (time < from || time > to) continue
      for (let k = starts[e]; k < starts[e + 1]; k += 1) add(prices[k], amounts[k], sides[e] === 'buy')
    }
  }
}

/** 一整分钟的成交按最小价位的累计（见 memo 的格式）。 */
function minuteTally(instrument: SimInstrument, minute: number): Float64Array {
  const key = `${instrument.ref}:${minute}`
  const cached = memo.get(key)
  if (cached) return cached
  // 成交都在这一分钟的最高、最低之间（秒点的极值就是分钟的极值），所以按价位开一张稠密的表直接加，再挤掉没成交的价位。
  const { sim: spec, precision } = instrument
  const factor = 10 ** precision
  const detail = minuteDetail(spec, minute)
  const low = Math.round(priceAt(spec, Math.min(...detail.path)) * factor)
  const high = Math.round(priceAt(spec, Math.max(...detail.path)) * factor)
  const dense = new Float64Array((high - low + 1) * 3)
  const minuteStart = SIM_EPOCH + minute * MINUTE
  addPrints(instrument, detail, minuteStart, minuteStart + MINUTE - 1, (tick, amount, buy) => {
    const at = (tick - low) * 3
    dense[at] += 1
    dense[at + (buy ? 1 : 2)] += amount
  })
  let count = 0
  for (let at = 0; at < dense.length; at += 3) if (dense[at] > 0) count += 1
  const tally = new Float64Array(count * 4)
  for (let at = 0, index = 0; at < dense.length; at += 3) {
    if (dense[at] === 0) continue
    tally.set([low + at / 3, dense[at], dense[at + 1], dense[at + 2]], index)
    index += 4
  }
  while (memoSize + count > MEMO_LIMIT && memo.size) {
    const [oldest, rows] = memo.entries().next().value!
    memo.delete(oldest)
    memoSize -= rows.length / 4
  }
  memo.set(key, tally)
  memoSize += count
  return tally
}

function slot(into: Map<number, PriceTally>, bucket: number): PriceTally {
  let entry = into.get(bucket)
  if (!entry) into.set(bucket, (entry = { volume: 0, trades: 0, buy: 0, sell: 0 }))
  return entry
}

/** 把成交时间在 [from, to] 里的逐笔加进 into（桶序号 → 累计）。from、to 应已夹在 [SIM_EPOCH, 现在] 里。 */
export function addVolumeAtPrice(
  instrument: SimInstrument,
  from: number,
  to: number,
  group: number,
  into: Map<number, PriceTally>,
): void {
  for (let minute = minuteIndex(from); minute <= minuteIndex(to); minute += 1) {
    const minuteStart = SIM_EPOCH + minute * MINUTE
    if (minuteStart >= from && minuteStart + MINUTE - 1 <= to) {
      const tally = minuteTally(instrument, minute)
      for (let index = 0; index < tally.length; index += 4) {
        const entry = slot(into, Math.floor(tally[index] / group))
        entry.trades += tally[index + 1]
        entry.buy += tally[index + 2]
        entry.sell += tally[index + 3]
        entry.volume += tally[index + 2] + tally[index + 3]
      }
      continue
    }
    addPrints(instrument, minuteDetail(instrument.sim, minute), from, to, (tick, amount, buy) => {
      const entry = slot(into, Math.floor(tick / group))
      entry.trades += 1
      entry.volume += amount
      if (buy) entry.buy += amount
      else entry.sell += amount
    })
  }
}

/** 累计换成接口的形状，价格升序。 */
export function volumeRows(
  instrument: SimInstrument,
  group: number,
  tally: ReadonlyMap<number, PriceTally>,
): PriceVolume[] {
  const factor = 10 ** instrument.precision
  return [...tally]
    .sort(([a], [b]) => a - b)
    .map(([bucket, entry]) => ({
      price: (bucket * group) / factor,
      volume: entry.volume,
      trades: entry.trades,
      buyVolume: entry.buy,
      sellVolume: entry.sell,
    }))
}
