// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from './types'

// K 线序列的纯操作：整理、往左补历史、实时更新、Heikin Ashi、精度推断。序列一律按时间升序。
// 柱按序号认（照 TradingView 的 Renko：同一时刻可以有几块砖），不按时间去重：时间相同的几根是几根柱，保持给的先后。

/** 按时间升序整理（稳定排序：时间相同的保持给的先后）。 */
export function normalizeBars(input: readonly Bar[]): Bar[] {
  return [...input].sort((a, b) => a.time - b.time)
}

export function prependBars(current: readonly Bar[], older: readonly Bar[]): { bars: Bar[]; added: number } {
  const first = current[0]?.time ?? Infinity
  const fresh = normalizeBars(older).filter((item) => item.time < first)
  return { bars: [...fresh, ...current], added: fresh.length }
}

export type BarUpdate = { kind: 'append' | 'update' | 'ignored'; bars: Bar[] }
/** 实时更新的做法：append 新开一根，replace 改最后一根；不给时按时间认（时间柱：同一时间改最后一根，更晚的新开一根）。 */
export type UpdateKind = 'append' | 'replace'

/** 实时更新。比最后一根早的忽略（序列保持按时间升序）；replace 时还没有柱就新开一根。 */
export function applyBarUpdate(current: readonly Bar[], next: Bar, kind?: UpdateKind): BarUpdate {
  const last = current[current.length - 1]
  if (!last) return { kind: 'append', bars: [next] }
  const replace = kind === undefined ? next.time === last.time : kind === 'replace'
  const before = replace ? current[current.length - 2] : last
  if (before && next.time < before.time) return { kind: 'ignored', bars: current as Bar[] }
  return replace
    ? { kind: 'update', bars: [...current.slice(0, -1), next] }
    : { kind: 'append', bars: [...current, next] }
}

export function heikinAshi(bars: readonly Bar[]): Bar[] {
  const out: Bar[] = []
  for (let index = 0; index < bars.length; index++) {
    const item = bars[index]
    const close = (item.open + item.high + item.low + item.close) / 4
    const previous = out[index - 1]
    const open = previous ? (previous.open + previous.close) / 2 : (item.open + item.close) / 2
    out.push({
      time: item.time,
      open,
      close,
      high: Math.max(item.high, open, close),
      low: Math.min(item.low, open, close),
      volume: item.volume,
    })
  }
  return out
}

const decimals = (value: number) => {
  for (let places = 0; places < 8; places++)
    if (Math.abs(Math.round(value * 10 ** places) - value * 10 ** places) < 1e-7) return places
  return 8
}

export function inferPrecision(bars: readonly Bar[], sample = 200): number {
  if (bars.length === 0) return 2
  let places = 0
  for (let index = Math.max(0, bars.length - sample); index < bars.length; index++) {
    const item = bars[index]
    places = Math.max(places, decimals(item.open), decimals(item.high), decimals(item.low), decimals(item.close))
  }
  return places
}

/** 按时间找 K 线序号（升序二分）：时间相同的几根取第一根，找不到返回 -1。 */
export function indexOfTime(bars: readonly Bar[], time: number): number {
  let low = 0
  let high = bars.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (bars[mid].time < time) low = mid + 1
    else high = mid
  }
  return bars[low]?.time === time ? low : -1
}
