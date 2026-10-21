// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'

// 统计面板（成交量统计、市场统计）共用的成交额：30 分钟 K 线的 volume 与 buyVolume（#38，不另开接口），最近 24 小时一格一格地
// 算主动买、主动卖成交额。市场统计的「成交流」跟成交量统计用同一份算法，两边的数才对得上（#38 决定 4）。
// - K 线的量是币，按每一格的典型价（(高 + 低 + 收) / 3）折成美元：K 线里没有逐笔的成交额，典型价是通常的近似。
// - 格按 UTC 对齐（跟 K 线一样）；没有成交的格算 0。

export const INTERVAL = 'M30'
export const BUCKET_MS = 30 * 60_000
/** 24 小时几格。 */
export const WINDOW = 48

export type FlowBucket = { time: number; buy: number; sell: number }

/** 典型价折成美元。 */
const typical = (bar: Bar) => (bar.high + bar.low + bar.close) / 3

/** 把一根实时 K 线并进来：同一根就换掉，新的接在后面；按时间排好，只留最近 keep 根。 */
export function mergeBar(bars: readonly Bar[], bar: Bar, keep = 2 * WINDOW): Bar[] {
  const out = bars.filter((item) => item.time !== bar.time)
  out.push(bar)
  out.sort((a, b) => a.time - b.time)
  return out.slice(-keep)
}

/** K 线有没有主动买量：数据源不给就分不出买卖。 */
export const hasBuyVolume = (bars: readonly Bar[]) => bars.every((bar) => bar.buyVolume !== undefined)

/**
 * now 所在的那一格往前 count 格（最早的在前），每格的主动买、主动卖成交额（美元）。end 往前挪 offset 格，
 * 取前一个 24 小时用（成交量统计的百分比）。
 */
export function bucketsAt(bars: readonly Bar[], now: number, count = WINDOW, offset = 0): FlowBucket[] {
  const byTime = new Map(bars.map((bar) => [bar.time, bar]))
  const last = Math.floor(now / BUCKET_MS) * BUCKET_MS - offset * BUCKET_MS
  const out: FlowBucket[] = []
  for (let i = count - 1; i >= 0; i -= 1) {
    const time = last - i * BUCKET_MS
    const bar = byTime.get(time)
    const buy = bar ? (bar.buyVolume ?? 0) * typical(bar) : 0
    const sell = bar ? Math.max(0, bar.volume - (bar.buyVolume ?? 0)) * typical(bar) : 0
    out.push({ time, buy, sell })
  }
  return out
}
