// SPDX-License-Identifier: AGPL-3.0-only
// 联动组内同步十字线与可见时间范围时，时刻和柱怎么对（TradingView 的 Sync in layout、ATAS 的 Sync Crosshair）。
// 图与图的周期、品种可以不同，所以十字线和范围都按时间说话，各图拿自己的柱去对。引擎约定一根柱画在它的开盘时间上（柱心），
// 这里同样：开盘时间落在柱心，相邻两柱之间按时间线性插值，两头按一根的时间外推。纯函数，不碰引擎和 DOM。

type Timed = { readonly time: number }

/** 最后一根开盘时间不晚于 time 的柱的序号；没有（time 早于第一根）是 -1。柱按时间升序，同一时间可以有几根（非时间柱）。 */
function lastAtOrBefore(bars: readonly Timed[], time: number): number {
  let low = 0
  let high = bars.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (bars[mid].time <= time) low = mid + 1
    else high = mid
  }
  return low - 1
}

/**
 * 一根柱占多少时间：定长周期（intervalMs）直接用；非时间柱和月线没有定长，取最近几根开盘时间间隔的中位数；
 * 估不出来（不到两根）是 0。
 */
export function barStep(bars: readonly Timed[], intervalMs: number | null): number {
  if (intervalMs !== null && intervalMs > 0) return intervalMs
  const gaps: number[] = []
  for (let k = Math.max(1, bars.length - 20); k < bars.length; k++) {
    const gap = bars[k].time - bars[k - 1].time
    if (gap > 0) gaps.push(gap)
  }
  if (gaps.length === 0) return 0
  gaps.sort((a, b) => a - b)
  return gaps[gaps.length >> 1]
}

/**
 * 包含 time 那一刻的柱的序号（周期不同的图落到包含那一刻的柱，例：1 分钟图 10:03 的光标，5 分钟图落在 10:00 那根）；
 * 那一刻没有柱（早于第一根、晚于最后一根收盘、落在定长周期的柱之间的空档里）是 -1。
 * 定长周期的柱占 [开盘, 开盘 + 周期)；没有定长周期的（非时间柱、月线）占到下一根开盘，最后一根占一个估出来的间隔。
 */
export function barContaining(bars: readonly Timed[], time: number, intervalMs: number | null): number {
  const index = lastAtOrBefore(bars, time)
  if (index < 0) return -1
  const span =
    intervalMs !== null && intervalMs > 0
      ? intervalMs
      : index < bars.length - 1
        ? Infinity
        : barStep(bars, null) || Number.MIN_VALUE
  return time - bars[index].time < span ? index : -1
}

/** 逻辑序号（可带小数，可超出两头）对应的时刻。step 是一根的时间（barStep），两头外推用。 */
export function timeAtLogical(bars: readonly Timed[], logical: number, step: number): number {
  const last = bars.length - 1
  if (logical <= 0) return bars[0].time + logical * step
  if (logical >= last) return bars[last].time + (logical - last) * step
  const index = Math.floor(logical)
  return bars[index].time + (logical - index) * (bars[index + 1].time - bars[index].time)
}

/** 时刻对应的逻辑序号：timeAtLogical 的反函数。 */
export function logicalAtTime(bars: readonly Timed[], time: number, step: number): number {
  const last = bars.length - 1
  if (time <= bars[0].time) return (time - bars[0].time) / step
  if (time >= bars[last].time) return last + (time - bars[last].time) / step
  // 最后一根不晚于 time 的柱，它的下一根一定晚于 time，间隔大于 0。
  const index = lastAtOrBefore(bars, time)
  return index + (time - bars[index].time) / (bars[index + 1].time - bars[index].time)
}

/** 可见范围（左右边缘的逻辑序号）换成左右边缘的时刻；没有柱、估不出一根的时间是 null。 */
export function rangeToTimes(
  bars: readonly Timed[],
  intervalMs: number | null,
  range: { from: number; to: number },
): { from: number; to: number } | null {
  const step = barStep(bars, intervalMs)
  if (bars.length === 0 || step <= 0) return null
  return { from: timeAtLogical(bars, range.from, step), to: timeAtLogical(bars, range.to, step) }
}

/** 别的图的可见时间范围换成这张图的逻辑序号范围；没有柱、估不出一根的时间、范围不成立是 null。 */
export function timesToRange(
  bars: readonly Timed[],
  intervalMs: number | null,
  times: { from: number; to: number },
): { from: number; to: number } | null {
  const step = barStep(bars, intervalMs)
  if (bars.length === 0 || step <= 0) return null
  const from = logicalAtTime(bars, times.from, step)
  const to = logicalAtTime(bars, times.to, step)
  return to > from ? { from, to } : null
}

/**
 * 多股对比（#3005）开页时每张日 K 先摆成的样子：最新一根右对齐、看最近 bars 根，右边照引擎默认留 pad 根的空（DEFAULT_OPTIONS.timeScale.rightOffset 是 5）。
 * 各只都这样摆、再按时间互相同步，开页时就是同一段日子，不用先拖一下。不到 bars 根的从第一根起。没有柱是 null。
 */
export function latestWindow(barCount: number, bars: number, pad: number): { from: number; to: number } | null {
  if (barCount <= 0 || bars <= 0) return null
  const last = barCount - 1
  return { from: Math.max(-0.5, last - bars + 0.5), to: last + 0.5 + pad }
}
