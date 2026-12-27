// SPDX-License-Identifier: AGPL-3.0-only

// 蒙特卡洛（回测面板「是本事还是运气」页）。照 NinjaTrader 8 的 Monte Carlo Simulation：
// https://ninjatrader.com/support/helpguides/nt8/running_a_monte_carlo_simulati.htm（2026-12-27 读）。
//   M1 有放回随机抽样：把已平仓交易的盈亏随机组合成若干次模拟，每次抽「每次模拟的笔数」笔；
//   M2 参数：统计量、只看赢/亏/都要、只看多/空/都要、去掉盈利极端值 %、去掉亏损极端值 %、模拟次数、每次的笔数；
//   M3 图：横轴是升序排列后的分位位置，纵轴是统计量。并列时按真实笔数分别算低于、等于和高于的比例。
// 官方页没写模拟次数的默认值；这里默认 1000（用户指定，TradeStation 的 Monte Carlo 默认也是 1000）。
// 极端值怎么去：官方页只写「去掉盈利（亏损）的极端值百分之几」，我们按金额排序，盈利去最大的、亏损去最亏的，个数向下取整。

/** 固定种子：同一份交易每次出同一张图（用户要求可复现）。数值本身没有含义。 */
export const MC_SEED = 20260101

export type McTrade = { pnl: number; side: 'long' | 'short' }
export type McStatistic = 'profit' | 'drawdown'
export type McFilter = {
  results: 'all' | 'wins' | 'losses'
  side: 'all' | 'long' | 'short'
  dropWinPct: number
  dropLossPct: number
}

export function mcPool(trades: readonly McTrade[], filter: McFilter): number[] {
  const kept = trades.filter(
    (trade) =>
      (filter.side === 'all' || trade.side === filter.side) &&
      (filter.results === 'all' || (filter.results === 'wins' ? trade.pnl > 0 : trade.pnl < 0)),
  )
  if (filter.dropWinPct === 0 && filter.dropLossPct === 0) return kept.map((trade) => trade.pnl)
  const drop = (sign: 1 | -1, percent: number) => {
    const ranked = kept.filter((trade) => trade.pnl * sign > 0).sort((a, b) => b.pnl * sign - a.pnl * sign)
    const count = Math.floor((Math.max(0, Math.min(100, percent)) / 100) * ranked.length)
    return new Set(ranked.slice(0, count))
  }
  const gone = new Set([...drop(1, filter.dropWinPct), ...drop(-1, filter.dropLossPct)])
  return kept.filter((trade) => !gone.has(trade)).map((trade) => trade.pnl)
}

export function sequenceStat(length: number, draw: () => number, statistic: McStatistic): number {
  let total = 0
  let peak = 0
  let drawdown = 0
  for (let i = 0; i < length; i += 1) {
    total += draw()
    if (statistic === 'drawdown') {
      peak = Math.max(peak, total)
      drawdown = Math.min(drawdown, total - peak)
    }
  }
  // 小数累加的尾差（0.1 − 0.1 …）会把持平数成盈或亏：收到 1e-8。
  return Math.round((statistic === 'profit' ? total : drawdown) * 1e8) / 1e8 || 0
}

/** mulberry32：小而快的种子随机数。 */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/** 每片最多抽样 10 万笔，确保在界面允许的最大笔数下每次模拟后都能检查时间预算。 */
export const MC_DRAWS = 100_000

/** 一片的模拟次数：只由每次的笔数定（最多 50，笔数多了就少，至少 1），所以一口气算和分片算（每片之间让出主线程）结果逐位相同。 */
export const mcSliceSize = (trades: number) =>
  Math.max(1, Math.min(50, Math.floor(MC_DRAWS / Math.max(1, Math.floor(trades)))))

/** 第 index 片（从 0 起）：每片自己的种子由总种子和片号定，片与片互不依赖。 */
export function mcSlice(
  pool: readonly number[],
  options: { simulations: number; trades: number; seed: number; statistic: McStatistic },
  index: number,
): Float64Array {
  const size = mcSliceSize(options.trades)
  const from = index * size
  const count = Math.max(0, Math.min(size, Math.floor(options.simulations) - from))
  const out = new Float64Array(count)
  if (pool.length === 0 || count === 0) return out
  const next = random(options.seed + Math.imul(index, 0x9e3779b1))
  const length = Math.max(0, Math.floor(options.trades))
  const draw = () => pool[Math.floor(next() * pool.length)]!
  for (let run = 0; run < count; run += 1) out[run] = sequenceStat(length, draw, options.statistic)
  return out
}

export const mcSlices = (simulations: number, trades: number) =>
  Math.max(0, Math.ceil(Math.floor(simulations) / mcSliceSize(trades)))

/** 合并各片并升序；池子是空的给空。 */
export function mcMerge(parts: readonly Float64Array[]): Float64Array {
  const out = new Float64Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out.sort()
}

/** 返回升序的统计量，长度是模拟次数；池子是空的给空。 */
export function mcRun(
  pool: readonly number[],
  options: { simulations: number; trades: number; seed: number; statistic: McStatistic },
): Float64Array {
  if (pool.length === 0) return new Float64Array()
  return mcMerge(
    Array.from({ length: mcSlices(options.simulations, options.trades) }, (_, index) => mcSlice(pool, options, index)),
  )
}

/** 取升序数组在分位位置 p（0 到 1）处的值。 */
export function mcQuantile(sorted: ArrayLike<number>, p: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))]!
}

/** 每隔一个百分点取一个分位值。 */
export function mcCurve(sorted: ArrayLike<number>): { percent: number; value: number }[] {
  if (sorted.length === 0) return []
  return Array.from({ length: 101 }, (_, percent) => ({ percent, value: mcQuantile(sorted, percent / 100) }))
}

/** 升序结果里低于、等于、高于 value 的模拟各占几成（0 到 1）。并列值多时，别拿分位数当「低于的比例」读。 */
export function mcShares(sorted: ArrayLike<number>, value: number): { below: number; equal: number; above: number } {
  const total = sorted.length
  if (total === 0) return { below: 0, equal: 0, above: 0 }
  const first = (goal: (v: number) => boolean) => {
    let lo = 0
    let hi = total
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (goal(sorted[mid]!)) hi = mid
      else lo = mid + 1
    }
    return lo
  }
  const below = first((v) => v >= value)
  const notAbove = first((v) => v > value)
  return { below: below / total, equal: (notAbove - below) / total, above: (total - notAbove) / total }
}
