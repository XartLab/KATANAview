// SPDX-License-Identifier: AGPL-3.0-only
// A 股历史牛股（#2729，复盘吧 Z63「历史牛股」）：由一只票的逐日收盘与交易所昨收，算 N 个交易日里的最大涨幅段。纯函数，
// 真实源（本机服务读全市场日线存档）与模拟源跑同一份。思路参考 tick-stock-panel 的「由本机存的日线自己算」（它的 indicators/pipeline.py，MIT，
// 2026-12-06 读；TSP 没有牛股榜，只借「不靠上游榜单、拿日线回算」这条路），算法按 #2729 定的口径自己写。
//
// 口径（#2729「实现决定」）：
// - 价格是前复权：逐日涨幅 = 收盘 ÷ 交易所昨收（除权除息那天的昨收是除权参考价），连乘成一条复权指数 R，R 的比值就是前复权价的比值。
//   这只票停牌的日子（那天存了档、但它没行情）不算一天涨跌：复牌那天的昨收就是停牌前的收盘，连乘接得上。
// - 区间涨幅 = 窗口里最高的复权收盘 ÷ 起点前一日（基准日）的复权收盘 − 1。窗口是基准日之后的 N 个交易日（按全市场的交易日历数，停牌的日子也占一天），
//   见顶日是窗口里复权收盘最高的那天（同高取早的）；段 = 起点（基准日的下一天）到见顶日。
// - 存档缺的那天（全市场都没存，stored 是 false）那天的涨跌算不出来：窗口到它前一天为止，段不跨过它（不补、不插值）。
// - 每个基准日只取它窗口里的最高点作一段候选；同一只票的候选按涨幅从高到低贪心挑，跟已挑的段（起点到见顶）有一天重叠就跳过，最多挑 maxSegments 段。
// - 新股：在存档头一天之后才头一次有行情的票，它自己的前 ipoSkip 个有行情的交易日不用（基准日也不能落在里面）。存档头一天就在的当老股。
// - 段内涨停次数、最高连板：起点到见顶之间收在涨停价上的天数、最长的连续涨停天数（中间停牌或没涨停就断）；涨停由调用方按交易所规则判好传进来。
// - PIT：end 是回放的那天（下标），只用那天及以前；见顶日就是 end（到这天还在创新高）的段标 ongoing「进行中」。

import { themesOfReasons } from './cn-themes'
import { CN_BULL_IPO_SKIP, CN_BULL_MAX_SEGMENTS } from './wire/cn/bull-history'

export type BullSeries = {
  /** 交易日历（YYYY-MM-DD，从早到晚），下面几列都跟它等长。 */
  dates: readonly string[]
  /** 那天全市场的日线存了没有。 */
  stored: readonly boolean[]
  /** 不复权收盘；那天没有行情是 NaN（或不大于 0）。 */
  close: ArrayLike<number>
  /** 交易所口径的昨收（除权除息日是除权参考价）。 */
  prev: ArrayLike<number>
  /** 那天收在涨停价上（真值）。 */
  limitUp: ArrayLike<number | boolean>
}

export type BullSegment = {
  /** 基准日（起点前一天）、起点、见顶日的下标。 */
  base: number
  start: number
  peak: number
  baseDate: string
  startDate: string
  peakDate: string
  /** 区间涨幅（%）：见顶日复权收盘 ÷ 基准日复权收盘 − 1。 */
  gain: number
  /** 起点到见顶收在涨停价上的天数。 */
  limitUps: number
  /** 起点到见顶最长的连续涨停天数。 */
  maxStreak: number
  /** 见顶日就是 end：到回放的那天还在创新高。 */
  ongoing: boolean
}

export type BullOptions = {
  /** 回放的那天（下标，含）；不给是最后一天。 */
  end?: number
  maxSegments?: number
  ipoSkip?: number
}

const positive = (value: number) => Number.isFinite(value) && value > 0

/**
 * 复权指数：有行情的那天是到那天为止逐日（收盘 ÷ 昨收）的连乘，没行情的是 NaN。只看到 end 为止。
 * 存档缺的那天之后照样接着乘（缺的那天的涨跌丢了），所以段不许跨过缺的那天（见 bullSegments）。
 */
export function bullIndex(series: BullSeries, end: number): Float64Array {
  const out = new Float64Array(series.dates.length).fill(Number.NaN)
  let level = 1
  for (let at = 0; at <= end; at++) {
    const close = series.close[at]
    const prev = series.prev[at]
    if (!series.stored[at] || !positive(close) || !positive(prev)) continue
    level *= close / prev
    out[at] = level
  }
  return out
}

/** 这只票最早能当基准日的下标：新股跳过自己的前 ipoSkip 个有行情的交易日；老股（存档头一天就在）从头起。没有行情是 -1。 */
function firstBase(index: Float64Array, stored: readonly boolean[], end: number, ipoSkip: number): number {
  const first = index.findIndex((value) => !Number.isNaN(value))
  if (first < 0 || first > end) return -1
  const archiveStart = stored.indexOf(true)
  if (first <= archiveStart) return first
  let seen = 0
  for (let at = first; at <= end; at++) {
    if (Number.isNaN(index[at])) continue
    if (seen === ipoSkip) return at
    seen++
  }
  return -1
}

type Candidate = { base: number; peak: number; gain: number }

/**
 * 一只票、窗口 days 个交易日的最大涨幅段（见文件头的口径），按涨幅从高到低，最多 maxSegments 段。
 * 窗口最大值用单调队列（每个下标进出一次），全市场 5000 多只、260 天也只是线性的量。
 */
export function bullSegments(series: BullSeries, days: number, options: BullOptions = {}): BullSegment[] {
  const length = series.dates.length
  const end = Math.min(options.end ?? length - 1, length - 1)
  const maxSegments = options.maxSegments ?? CN_BULL_MAX_SEGMENTS
  const ipoSkip = options.ipoSkip ?? CN_BULL_IPO_SKIP
  if (end < 1 || days < 1) return []
  const index = bullIndex(series, end)
  const from = firstBase(index, series.stored, end, ipoSkip)
  if (from < 0) return []
  // 每个下标往后第一个没存档的日子（没有是 length）：窗口到它前一天为止。
  const gapAfter = new Int32Array(length + 1).fill(length)
  for (let at = length - 1; at >= 0; at--) gapAfter[at] = series.stored[at] ? gapAfter[at + 1] : at
  const candidates: Candidate[] = []
  const queue: number[] = []
  let head = 0
  let pushed = from
  for (let base = from; base < end; base++) {
    if (Number.isNaN(index[base])) continue
    const limit = Math.min(base + days, gapAfter[base + 1] - 1, end)
    // 窗口右端只会往右挪（基准日、缺档的位置、end 都不往回走），越过的旧下标从队头出。
    for (pushed = Math.max(pushed, base + 1); pushed <= limit; pushed++) {
      const value = index[pushed]
      if (Number.isNaN(value)) continue
      // 同高留早的：只弹严格比它小的。
      while (queue.length > head && index[queue[queue.length - 1]] < value) queue.pop()
      queue.push(pushed)
    }
    while (queue.length > head && queue[head] <= base) head++
    // 队里可能留着越过缺档的下标（上一个基准日的窗口在缺档之前、这个基准日跳过了缺档）：它们 ≤ base，上面已经出队。
    if (queue.length === head || queue[head] > limit) continue
    const peak = queue[head]
    const gain = (index[peak] / index[base] - 1) * 100
    if (gain > 0) candidates.push({ base, peak, gain })
  }
  candidates.sort((a, b) => b.gain - a.gain || a.peak - b.peak || a.base - b.base)
  const picked: Candidate[] = []
  for (const candidate of candidates) {
    if (picked.length >= maxSegments) break
    const start = candidate.base + 1
    if (picked.some((other) => start <= other.peak && other.base + 1 <= candidate.peak)) continue
    picked.push(candidate)
  }
  return picked.map(({ base, peak, gain }) => {
    let limitUps = 0
    let run = 0
    let maxStreak = 0
    for (let at = base + 1; at <= peak; at++) {
      if (series.limitUp[at] && positive(series.close[at])) {
        limitUps++
        run++
        if (run > maxStreak) maxStreak = run
      } else run = 0
    }
    return {
      base,
      start: base + 1,
      peak,
      baseDate: series.dates[base],
      startDate: series.dates[base + 1],
      peakDate: series.dates[peak],
      gain,
      limitUps,
      maxStreak,
      ongoing: peak === end,
    }
  })
}

/** 全市场汇总：每只票的段摊平，按涨幅从高到低（同涨幅见顶早的在前，再按代码），取前 top 段。 */
export function rankBullSegments<T extends { symbol: string; segment: BullSegment }>(
  items: readonly T[],
  top: number,
): T[] {
  return [...items]
    .sort(
      (a, b) =>
        b.segment.gain - a.segment.gain ||
        a.segment.peak - b.segment.peak ||
        (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0),
    )
    .slice(0, Math.max(0, top))
}

/**
 * 一段的题材：起点到见顶这些天里，这只票在涨停原因存档里的原因按「+」拆成题材（同 cn.themes），出现天数最多的那个；同数取先出现的。
 * reasons 是逐日的原因原文，那天没存档、或这只票那天不在涨停原因表里是 null / undefined；一个都没有是 null（界面写「—」，不猜）。
 */
export function bullTheme(reasons: readonly (string | null | undefined)[]): string | null {
  const counts = new Map<string, number>()
  for (const reason of reasons)
    for (const theme of themesOfReasons(reason ?? undefined)) counts.set(theme, (counts.get(theme) ?? 0) + 1)
  let best: string | null = null
  let most = 0
  // Map 按头一次放进去的先后走：同数时先出现的不被后来的顶掉。
  for (const [theme, count] of counts)
    if (count > most) {
      best = theme
      most = count
    }
  return best
}
