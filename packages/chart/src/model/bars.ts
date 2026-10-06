import type { Bar } from './types'

// K 线序列的纯操作：整理、往左补历史、实时更新、Heikin Ashi、精度推断。序列一律按时间升序。

export function normalizeBars(input: readonly Bar[]): Bar[] {
  const byTime = new Map<number, Bar>()
  for (const item of input) byTime.set(item.time, item)
  return [...byTime.values()].sort((a, b) => a.time - b.time)
}

export function prependBars(current: readonly Bar[], older: readonly Bar[]): { bars: Bar[]; added: number } {
  const first = current[0]?.time ?? Infinity
  const fresh = normalizeBars(older).filter((item) => item.time < first)
  return { bars: [...fresh, ...current], added: fresh.length }
}

export type BarUpdate = { kind: 'append' | 'update' | 'ignored'; bars: Bar[] }

export function applyBarUpdate(current: readonly Bar[], next: Bar): BarUpdate {
  const last = current[current.length - 1]
  if (!last || next.time > last.time) return { kind: 'append', bars: [...current, next] }
  if (next.time === last.time) return { kind: 'update', bars: [...current.slice(0, -1), next] }
  return { kind: 'ignored', bars: current as Bar[] }
}

export function heikinAshi(bars: readonly Bar[]): Bar[] {
  const out: Bar[] = []
  for (let index = 0; index < bars.length; index++) {
    const item = bars[index]
    const close = (item.open + item.high + item.low + item.close) / 4
    const previous = out[index - 1]
    const open = previous ? (previous.open + previous.close) / 2 : (item.open + item.close) / 2
    out.push({ time: item.time, open, close, high: Math.max(item.high, open, close), low: Math.min(item.low, open, close), volume: item.volume })
  }
  return out
}

const decimals = (value: number) => {
  for (let places = 0; places < 8; places++) if (Math.abs(Math.round(value * 10 ** places) - value * 10 ** places) < 1e-7) return places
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

/** 按时间找 K 线序号（升序二分），找不到返回 -1。 */
export function indexOfTime(bars: readonly Bar[], time: number): number {
  let low = 0
  let high = bars.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (bars[mid].time === time) return mid
    if (bars[mid].time < time) low = mid + 1
    else high = mid - 1
  }
  return -1
}
