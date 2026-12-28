// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//
// A 股盘中分钟特征（#3043，TSP G03「盘中信号（分钟 K）」）：一只股票一个交易日的一分钟 K（加昨收、涨跌停价）→ 逐分钟的读数：
// 分时均价、相对昨收与相对开盘涨跌幅、1 / 3 / 5 分钟放量比、距日内高低点、距开盘 30 分钟高低点，再加 TSP 没有的距涨停 / 距跌停。
// 口径照 tick-stock-panel（shy3130/tick-stock-panel，提交 e86be45，2026-12-24 读）的 backend/app/strategy/intraday_features.py
// build_feature_frame（48–178 行）；按我们的架构重写，没有拷代码。原许可证：
//   MIT License
//   Copyright (c) 2026 tick-stock-panel contributors
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// 跟 TSP 一样的口径（金样例 cn-minute-features.vectors.json 由 TSP 原函数跑出，逐位对上）：
// - 比例一律是小数（0.02 是 2%）：相对昨收 = 收 ÷ 昨收 − 1，相对开盘 = 收 ÷ 当天第一根的开盘价 − 1，距日内高 / 低 = 收 ÷ 到这一根为止的最高 / 最低 − 1。
// - 分时均价 = 当天累计成交额 ÷ 累计成交量（TSP 的量是手，除以「量 × 100」；我们的量已经是股，直接除）。累计量为 0 时是 null。
// - 放量比（今日基准）= 最近 N 根的量和 ÷ 再往前 N 根的量和，N 取 1、3、5。窗口按柱数数、只在本时段里回看（上午 09:31–11:30、下午 13:01–15:00），
//   不跨午休、不跨日；窗口不满（本时段第 2N 根之前）是 null，分母为 0 是 null（不是 0、不是无穷）。缺的分钟不补零量，窗口照柱数往前数。
// - 窗口不足、基准为零、缺昨收 → null；条件对 null 一律判不成立（cn-minute-replay.ts）。
//
// 跟 TSP 不同的地方（金样例里写 ours，脚本 packages/market/scripts/cn_minute_features_reference.py 文件头也写了）：
// 1. 开盘集合竞价那一根并进 09:31（mergeAuction）。腾讯的一分钟 K 一天 241 根，第一根 09:30 是竞价那一点（开高低收同价、量是竞价成交，
//    2026-12-24 实测 sh600000）；TSP 不管它，它就是上午第一根，于是「上午第 30 根」落在 09:59，放量比第一个窗口的分母也是竞价量。
//    并进 09:31 以后，上午正好 120 根、第 30 根是 10:00，开盘 30 分钟就是 09:30–10:00；开盘价仍是竞价价（相对开盘照 TSP 用当天第一根的开盘价）。
//    09:31 还没走完时只有竞价那一点，这时没有读数（等 09:31 走完再并），不拿竞价那一点单独当一根。
// 2. 开盘 30 分钟高低按钟点：钟点不晚于 10:00 的柱里的最高 / 最低，从第一根钟点不早于 10:00 的柱起才有。TSP 取「上午第 30 根」的累计高低，
//    中间缺了分钟时第 30 根落到 10:00 以后，窗口就混进了 10:00 以后的价；不缺分钟时两者一样。
// 3. 距涨停 / 距跌停（limitUpDist / limitDownDist）= 收 ÷ 涨停价（跌停价）− 1：A 股特有，TSP 没有。没有涨跌幅限制的票（新股头几天）是 null。
//
import { MINUTE_FEATURE_IDS } from './wire/cn/minute-signals'

// 时刻：clock 是柱的收盘钟点（北京时间，照腾讯写法 09:31 是 09:30–09:31 那一分钟），柱的开盘时刻是它减一分钟（barOpenTime）。

/** 特征的编号（数据集的列名、条件里的 feature 同一份，定义在 wire/cn/minute-signals.ts）。 */
export const MINUTE_FEATURES = MINUTE_FEATURE_IDS
export type MinuteFeature = (typeof MINUTE_FEATURES)[number]

/** 读数的量纲：价（元）、比例（小数，显示成百分数）、倍数（放量比）。阈值与显示照它换算。 */
export type FeatureUnit = 'price' | 'ratio' | 'multiple'
export const FEATURE_UNIT: Readonly<Record<MinuteFeature, FeatureUnit>> = {
  price: 'price',
  vwap: 'price',
  pctVsPrevClose: 'ratio',
  pctFromOpen: 'ratio',
  volRatio1: 'multiple',
  volRatio3: 'multiple',
  volRatio5: 'multiple',
  dayHighDist: 'ratio',
  dayLowDist: 'ratio',
  open30HighDist: 'ratio',
  open30LowDist: 'ratio',
  limitUpDist: 'ratio',
  limitDownDist: 'ratio',
}

/** 一分钟 K：量是股，额是元（上游不给额的是 null，如北交所）。 */
export type MinuteBar = {
  clock: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount: number | null
}

/**
 * 一只股票一个交易日的分钟 K。prevClose 是交易所口径的昨收；limitUp / limitDown 是这一天的涨跌停价（没有涨跌幅限制的是 null）。
 * ohlc 为 false：这一天只有每分钟收盘价，开高低都按收盘价写，要真实高低价的特征（NEEDS_HIGH_LOW）没有读数。
 * barsError：这一天要一分钟 K 没要到（上游的原话），照算价与量、按只有每分钟收盘价标。limitError：认上市日的日 K 没要到，涨跌停价不知道。
 * truncated：数据源没有从开盘给起（只给了这一天后半段），这一天不能算。
 */
export type MinuteDay = {
  symbol: string
  date: string
  prevClose: number | null
  limitUp: number | null
  limitDown: number | null
  bars: readonly MinuteBar[]
  ohlc?: boolean
  truncated?: boolean
  barsError?: string
  limitError?: string
}

/** 要分钟内真实最高最低价的特征：只有每分钟收盘价的日子判断不了。 */
export const NEEDS_HIGH_LOW: readonly MinuteFeature[] = ['dayHighDist', 'dayLowDist', 'open30HighDist', 'open30LowDist']

export type MinuteFeatureRow = { clock: string } & Record<MinuteFeature, number | null>

const MINUTE = 60_000
const BEIJING = 8 * 3_600_000

/** 柱的收盘钟点 → 柱的开盘时刻（毫秒 epoch）：date 那天北京时间 clock 减一分钟。 */
export function barOpenTime(date: string, clock: string): number {
  return Date.parse(`${date}T${clock}:00Z`) - BEIJING - MINUTE
}

/** 一个交易日连续竞价的 240 个分钟（收盘钟点）：09:31–11:30、13:01–15:00。 */
export const SESSION_CLOCKS: readonly string[] = (() => {
  const out: string[] = []
  for (const [from, to] of [
    [9 * 60 + 31, 11 * 60 + 30],
    [13 * 60 + 1, 15 * 60],
  ] as const)
    for (let minute = from; minute <= to; minute++)
      out.push(`${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`)
  return out
})()

const AUCTION_LAST = '09:30'
const OPEN_30_END = '10:00'

/** 上午还是下午（TSP：13 点及以后是下午）：滚动窗口不跨这条线。 */
const sessionOf = (clock: string): 0 | 1 => (clock >= '13:00' ? 1 : 0)

/**
 * 开盘集合竞价并进 09:31（文件头第 1 条）：第一根钟点不晚于 09:30 的是竞价，紧跟着 09:31 就并成一根（开盘价取竞价的，高低取两根的，
 * 收盘取 09:31 的，量、额相加；任一根没有额就没有额）；后面不是 09:31（还没走完，或缺了）就先去掉竞价那一根。
 */
export function mergeAuction(bars: readonly MinuteBar[]): MinuteBar[] {
  const first = bars[0]
  if (!first || first.clock > AUCTION_LAST) return [...bars]
  const next = bars[1]
  if (!next || next.clock !== '09:31') return bars.slice(1)
  const merged: MinuteBar = {
    clock: next.clock,
    open: first.open,
    high: Math.max(first.high, next.high),
    low: Math.min(first.low, next.low),
    close: next.close,
    volume: first.volume + next.volume,
    amount: first.amount === null || next.amount === null ? null : first.amount + next.amount,
  }
  return [merged, ...bars.slice(2)]
}

/** 到 now 为止走完了的柱：柱的收盘时刻（date 的 clock）不晚于 now。盘中最新那一根还在走，不算（只在走完的一分钟判）。 */
export function completedBars(date: string, bars: readonly MinuteBar[], now: number): MinuteBar[] {
  return bars.filter((bar) => barOpenTime(date, bar.clock) + MINUTE <= now)
}

const ratio = (value: number, base: number | null): number | null =>
  base !== null && base > 0 ? value / base - 1 : null

/**
 * 相对昨收按「收 × (1 ÷ 昨收) − 1」算，不按「收 ÷ 昨收 − 1」：TSP 的昨收是 join 进来的一列，polars 对它的除法实际按乘倒数算
 * （1.44.2 与 2.2.0 都是，2026-12-24 实测：10.3 ÷ 10.28 − 1 得 0.0019455252918287869，直接除是 …29009），两种写法最多差最后一位。
 * 照它的次序算，金样例才能逐位对上；别的比例（相对开盘、距高低）polars 是直接除，照直接除。
 */
const ratioToPrevClose = (value: number, base: number | null): number | null =>
  base !== null && base > 0 ? value * (1 / base) - 1 : null

/** 这一天逐根的读数（先并开盘竞价）。没有柱是空数组。 */
export function minuteFeatures(day: MinuteDay): MinuteFeatureRow[] {
  const bars = mergeAuction(day.bars)
  if (bars.length === 0) return []
  const dayOpen = bars[0].open
  const window = bars.filter((bar) => bar.clock <= OPEN_30_END)
  const open30High = window.length > 0 ? Math.max(...window.map((bar) => bar.high)) : null
  const open30Low = window.length > 0 ? Math.min(...window.map((bar) => bar.low)) : null
  // 本时段里的位置与量：滚动窗口按 (日, 时段) 分组。
  const sessionVolumes: [number[], number[]] = [[], []]
  let cumVolume = 0
  let cumAmount: number | null = 0
  let high = Number.NEGATIVE_INFINITY
  let low = Number.POSITIVE_INFINITY
  const rows: MinuteFeatureRow[] = []
  for (const bar of bars) {
    const volumes = sessionVolumes[sessionOf(bar.clock)]
    volumes.push(bar.volume)
    cumVolume += bar.volume
    cumAmount = cumAmount === null || bar.amount === null ? null : cumAmount + bar.amount
    high = Math.max(high, bar.high)
    low = Math.min(low, bar.low)
    const volRatio = (n: number): number | null => {
      const at = volumes.length
      if (at < 2 * n) return null
      let current = 0
      let before = 0
      for (let i = at - n; i < at; i++) current += volumes[i]
      for (let i = at - 2 * n; i < at - n; i++) before += volumes[i]
      return before > 0 ? current / before : null
    }
    const open30Ready = bar.clock >= OPEN_30_END
    const row: MinuteFeatureRow = {
      clock: bar.clock,
      price: bar.close,
      vwap: cumAmount !== null && cumVolume > 0 ? cumAmount / cumVolume : null,
      pctVsPrevClose: ratioToPrevClose(bar.close, day.prevClose),
      pctFromOpen: ratio(bar.close, dayOpen),
      volRatio1: volRatio(1),
      volRatio3: volRatio(3),
      volRatio5: volRatio(5),
      dayHighDist: ratio(bar.close, high),
      dayLowDist: ratio(bar.close, low),
      open30HighDist: open30Ready ? ratio(bar.close, open30High) : null,
      open30LowDist: open30Ready ? ratio(bar.close, open30Low) : null,
      limitUpDist: ratio(bar.close, day.limitUp),
      limitDownDist: ratio(bar.close, day.limitDown),
    }
    if (day.ohlc === false) for (const feature of NEEDS_HIGH_LOW) row[feature] = null
    rows.push(row)
  }
  return rows
}

// ── 覆盖情况：这一天的分钟 K 齐不齐、能不能拿来判 ──────────────────────

/**
 * 一天的问题（可以同时有几样）：
 * - suspended 停牌：交易日里一根柱都没有。
 * - halfDay 半天市：只有上午或只有下午有柱（盘中停牌、午后复牌）。
 * - gaps 缺分钟：开着市的时段里少了分钟（不补零量，窗口照柱数往前数，见文件头）。
 * - oneWord 一字板：每根开高低收都是涨停价（或都是跌停价）。读数照算，放量比与距高低照实写。
 * - closeOnly 只有每分钟收盘价：开高低按收盘价，距高低点没有读数。
 * - noAmount 没有成交额：分时均价是 null（北交所上游不给额）。
 * - noPrevClose 没有昨收：相对昨收是 null。
 * - truncated 数据源没从开盘给起：这一天不算。
 */
export type DayIssue =
  | 'suspended'
  | 'halfDay'
  | 'gaps'
  | 'oneWord'
  | 'closeOnly'
  | 'noAmount'
  | 'noPrevClose'
  | 'truncated'

export type DayCoverage = {
  /** 到这时应有几分钟（整天 240；盘中只数已经走完的）。 */
  expected: number
  /** 实有几根（并过开盘竞价）。 */
  present: number
  /** 开着市的时段里少了几分钟（半天市不算另一个时段）；第一处缺口的钟点。 */
  missing: number
  firstMissing: string | null
  /** 一字板是涨停还是跌停；不是一字是 null。 */
  oneWord: 'up' | 'down' | null
  issues: DayIssue[]
  /** 能不能拿来回放：停牌、没从开盘给起、一根柱都没有的不能。 */
  usable: boolean
}

/**
 * 一天的覆盖情况。upTo 是盘中「走完的最后一分钟」的钟点（只数到它为止应有的分钟）；整天给 null。
 * 时段只看有柱的那几个：只有下午有柱就是半天市，上午不当缺分钟。
 */
export function dayCoverage(day: MinuteDay, upTo: string | null = null): DayCoverage {
  const bars = mergeAuction(day.bars)
  const due = SESSION_CLOCKS.filter((clock) => upTo === null || clock <= upTo)
  const have = new Set(bars.map((bar) => bar.clock))
  const sessions = new Set(bars.map((bar) => sessionOf(bar.clock)))
  const issues: DayIssue[] = []
  if (day.truncated) issues.push('truncated')
  if (bars.length === 0) {
    if (due.length > 0 && !day.truncated) issues.push('suspended')
    return { expected: due.length, present: 0, missing: 0, firstMissing: null, oneWord: null, issues, usable: false }
  }
  const morningDue = due.some((clock) => sessionOf(clock) === 0)
  const afternoonDue = due.some((clock) => sessionOf(clock) === 1)
  const half = sessions.size === 1 && morningDue && afternoonDue
  if (half) issues.push('halfDay')
  const open = due.filter((clock) => sessions.has(sessionOf(clock)))
  const absent = open.filter((clock) => !have.has(clock))
  if (absent.length > 0) issues.push('gaps')
  const flat = (price: number | null) =>
    price !== null &&
    bars.every((bar) => bar.open === price && bar.high === price && bar.low === price && bar.close === price)
  const oneWord = flat(day.limitUp) ? 'up' : flat(day.limitDown) ? 'down' : null
  if (oneWord) issues.push('oneWord')
  if (day.ohlc === false) issues.push('closeOnly')
  if (bars.some((bar) => bar.amount === null)) issues.push('noAmount')
  if (day.prevClose === null || !(day.prevClose > 0)) issues.push('noPrevClose')
  return {
    expected: due.length,
    present: bars.length,
    missing: absent.length,
    firstMissing: absent[0] ?? null,
    oneWord,
    issues,
    usable: !day.truncated,
  }
}
