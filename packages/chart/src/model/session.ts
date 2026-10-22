// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from './types'

// 「一天」怎么算：交易所日历（#193）做出来之前，一律按 UTC 0 点切（加密货币本来就是这样）。
// 时段分隔线（每个日界一条竖线）和昨收（上一天最后一根的收盘价）都读这里，免得两处各算一遍。

export const DAY_MS = 86_400_000

/** 这一刻所在 UTC 日的 0 点。 */
export const utcDayStart = (time: number): number => Math.floor(time / DAY_MS) * DAY_MS

/**
 * 开盘时间 start、周期 intervalMs 的时间柱什么时候收（不含）：日内周期的桶从每个 UTC 日 0 点起算，当天最后一根截到日末
 * （7 分钟的最后一根是 23:55–24:00，次日 0 点重新起算）；一天以上的周期不截。月没有定长，不在这里。
 * 跟市场包 resample.ts 的 bucketEnd 同一条规则（图表包不依赖市场包，所以各写一份，两个包互不依赖，由应用层的对拍测试 bar-end-parity.test.ts 守着）。
 */
export const barEndTime = (start: number, intervalMs: number): number =>
  intervalMs >= DAY_MS ? start + intervalMs : Math.min(start + intervalMs, utcDayStart(start) + DAY_MS)

/** 第一根开盘时间 ≥ time 的序号（都比 time 早时是 bars.length）。bars 按时间升序，非时间柱同一毫秒可以有几根。 */
function firstAtOrAfter(bars: readonly Pick<Bar, 'time'>[], time: number): number {
  let low = 0
  let high = bars.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (bars[middle].time < time) low = middle + 1
    else high = middle
  }
  return low
}

/** 第 from 到 to 根里，开盘跨过了 UTC 日界（跟上一根不在同一个 UTC 日）的那些柱的序号，升序。第 0 根没有上一根，不算。 */
export function dayBreakIndices(bars: readonly Pick<Bar, 'time'>[], from: number, to: number): number[] {
  const out: number[] = []
  const last = Math.min(to, bars.length - 1)
  for (let index = Math.max(1, from); index <= last; index++)
    if (utcDayStart(bars[index].time) !== utcDayStart(bars[index - 1].time)) out.push(index)
  return out
}

/** 柱是不是日线以上：定长的 ≥ 一天，或宿主说明了（月线、年线没有定长）。 */
export const isDayBars = (options: { intervalMs: number | null; dayBars?: boolean }): boolean =>
  options.dayBars === true || (options.intervalMs !== null && options.intervalMs >= DAY_MS)

/**
 * 第 index 根「昨天」的收盘价：它所在 UTC 日之前最后一根的收盘价。intervalMs 是时间柱的周期（非时间柱 null）：
 * 日内周期和非时间柱取日界前最后一根（跨周末、没有成交的日子也取前面最近的一根）；日线取上一根；
 * 3 日、周、月这些一根跨好几天的周期没有「昨天」，是 null。没有更早的柱也是 null。
 */
export function previousDayClose(
  bars: readonly Pick<Bar, 'time' | 'close'>[],
  index: number,
  intervalMs: number | null,
  dayBars = false,
): number | null {
  const bar = bars[index]
  if (!bar) return null
  if (isDayBars({ intervalMs, dayBars })) return intervalMs === DAY_MS ? (bars[index - 1]?.close ?? null) : null
  const before = firstAtOrAfter(bars, utcDayStart(bar.time)) - 1
  return before >= 0 && before < index ? bars[before].close : null
}
