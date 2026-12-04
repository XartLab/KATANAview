// SPDX-License-Identifier: AGPL-3.0-only
// 由全市场日线存档（day-bars.ts）算区间涨跌、RPS、百日新高（#2167）。纯函数，不碰网络与文件。
// 口径（都是我们自定的，复盘吧的算法没公开，在界面与 PR 里写明「待核对」）：
// - 日涨幅 = 收 ÷ 昨收（昨收是交易所口径，除权除息后的参考价）；N 日涨幅 = 窗口里每一天的连乘 − 1。窗口里有一天没存档、或这只票那天没有行情，这只票这个窗口就没有数（null），
//   不跳过那天、不拿别的日子顶、不插值。
// - RPS：同一个窗口里有数的票按 N 日涨幅排序，RPS = 比它涨得少的票数 ÷（有数的票数 − 1）× 100（最弱 0、最强 100）；只有一只有数时不排名。
// - 价格调到同一口径：以终点那天的收盘为准，往前一天一天按交易所昨收换算（adjustment：调整后的价 = 当天价 × 系数）；中间断了（缺日）就到此为止，再往前的当没有。
// - 百日新高：终点那天收盘 ≥ 前 99 个交易日调整后收盘的最大值，100 天都有数才判。位置：终点收盘 ÷ 近 150 个交易日调整后最高价的最大值，150 天都有数才算。

import { boardOf } from '@katanaview/market/rules'
import { CN_NEW_HIGH, CN_PERIOD_RANK, CN_RPS } from '@katanaview/market/wire/cn/history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { LadderCounts, RegimeMetrics } from '@katanaview/market/cn-regime'
import type { DayFile } from './day-bars.ts'
import { closeOf } from './pools.ts'

export const RPS_WINDOWS = [50, 120, 250] as const
/** 价格位置的回看天数（复盘吧写「近 150 日最高」）。 */
export const POSITION_DAYS = 150
/** 百日新高的天数。 */
export const NEW_HIGH_DAYS = 100

export type Series = {
  ref: string
  name: string
  open: Float64Array
  high: Float64Array
  close: Float64Array
  prev: Float64Array
  amount: Float64Array
}

export type Matrix = {
  /** 交易日历（从早到晚）；存档里没有的日子也在，那天所有票都是 NaN。 */
  calendar: string[]
  /** 这个日历里哪些天存了档。 */
  stored: boolean[]
  series: Series[]
}

/** 按日历把存档摆成矩阵：calendar 是该有的交易日，files 是存下的。 */
export function buildMatrix(calendar: readonly string[], files: readonly DayFile[]): Matrix {
  const index = new Map(calendar.map((date, at) => [date, at]))
  const byRef = new Map<string, Series>()
  const stored = calendar.map(() => false)
  const size = calendar.length
  for (const file of files) {
    const at = index.get(file.date)
    if (at === undefined) continue
    stored[at] = true
    for (const [ref, name, open, high, , close, prev, , amount] of file.rows) {
      let series = byRef.get(ref)
      if (!series) {
        const blank = () => new Float64Array(size).fill(Number.NaN)
        series = { ref, name, open: blank(), high: blank(), close: blank(), prev: blank(), amount: blank() }
        byRef.set(ref, series)
      }
      // 同一天的简称以最晚那天为准（改名、戴帽）：文件按日期从早到晚读进来，后写的盖前面的。
      series.name = name
      series.open[at] = open
      series.high[at] = high
      series.close[at] = close
      series.prev[at] = prev
      series.amount[at] = amount
    }
  }
  return { calendar: [...calendar], stored, series: [...byRef.values()].sort((a, b) => a.ref.localeCompare(b.ref)) }
}

const valid = (value: number) => Number.isFinite(value) && value > 0

/** 终点 end（下标）往回 days 个交易日的涨幅（%）；窗口越过日历开头、或有一天没数，是 null。 */
export function periodChange(series: Series, end: number, days: number): number | null {
  if (end - days + 1 < 0) return null
  let product = 1
  for (let at = end - days + 1; at <= end; at++) {
    if (!valid(series.close[at]) || !valid(series.prev[at])) return null
    product *= series.close[at] / series.prev[at]
  }
  return (product - 1) * 100
}

/** 终点那天的 RPS：每个窗口一张 ref → 0..100；有数的票不到两只的窗口是空表。 */
export function rpsAt(matrix: Matrix, end: number): Record<(typeof RPS_WINDOWS)[number], Map<string, number>> {
  const out = { 50: new Map<string, number>(), 120: new Map<string, number>(), 250: new Map<string, number>() }
  for (const days of RPS_WINDOWS) {
    const changes: { ref: string; value: number }[] = []
    for (const series of matrix.series) {
      const value = periodChange(series, end, days)
      if (value !== null) changes.push({ ref: series.ref, value })
    }
    if (changes.length < 2) continue
    changes.sort((a, b) => a.value - b.value)
    // 并列的票取同一个名次（比它小的个数），不按排序先后分高低。
    let at = 0
    while (at < changes.length) {
      let last = at
      while (last + 1 < changes.length && changes[last + 1].value === changes[at].value) last++
      const rps = Math.round((at / (changes.length - 1)) * 10_000) / 100
      for (let index = at; index <= last; index++) out[days].set(changes[index].ref, rps)
      at = last + 1
    }
  }
  return out
}

/**
 * 调整系数：out[k] 是下标 end − k 那天的系数，调整后的价 = 当天价 × 系数；终点那天是 1，往前断了（缺日）的是 NaN。
 * 推法：从前一天到今天的涨幅是 收 ÷ 昨收，所以调整后的前一天价 = 今天调整后的收 × 昨收 ÷ 今天收 = 系数(今天) × 今天的昨收；
 * 没有除权时今天的昨收就是前一天的收，系数不变；除权那天两者不等，往前的价就按这个比例整体缩放。
 */
export function adjustment(series: Series, end: number, back: number): Float64Array {
  const out = new Float64Array(back).fill(Number.NaN)
  if (end < 0 || !valid(series.close[end])) return out
  out[0] = 1
  for (let k = 1; k < back && end - k >= 0; k++) {
    const today = end - k + 1
    const before = end - k
    if (!valid(series.close[before]) || !valid(series.prev[today])) break
    out[k] = (out[k - 1] * series.prev[today]) / series.close[before]
  }
  return out
}

/** 终点收盘是不是不低于前 99 天调整后收盘的最大值（100 天都有数才判；判不了是 null）。 */
export function isNewHigh(series: Series, end: number): boolean | null {
  if (end - NEW_HIGH_DAYS + 1 < 0) return null
  const factor = adjustment(series, end, NEW_HIGH_DAYS)
  let best = -Infinity
  for (let k = 1; k < NEW_HIGH_DAYS; k++) {
    if (Number.isNaN(factor[k])) return null
    best = Math.max(best, series.close[end - k] * factor[k])
  }
  return series.close[end] >= best
}

/** 终点收盘在近 150 天调整后最高价里的位置（%）；150 天没数全是 null。 */
export function pricePosition(series: Series, end: number): number | null {
  if (end - POSITION_DAYS + 1 < 0) return null
  const factor = adjustment(series, end, POSITION_DAYS)
  let best = -Infinity
  for (let k = 0; k < POSITION_DAYS; k++) {
    const high = series.high[end - k]
    if (Number.isNaN(factor[k]) || !valid(high)) return null
    best = Math.max(best, high * factor[k])
  }
  return (series.close[end] / best) * 100
}

const round = (value: number | null, digits: number) =>
  value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits

type Context = { matrix: Matrix; end: number; now: number; dataset: string }

/** 终点的下标：date 不写是存档里最后一天；写了但那天没存是 null。 */
export function endIndex(matrix: Matrix, date: string | undefined): number | null {
  if (date === undefined) {
    for (let at = matrix.calendar.length - 1; at >= 0; at--) if (matrix.stored[at]) return at
    return null
  }
  const at = matrix.calendar.indexOf(date)
  return at >= 0 && matrix.stored[at] ? at : null
}

const tableOf = ({ matrix, end, now, dataset }: Context, rows: DatasetRow[]): DatasetTable => ({
  dataset,
  asOf: closeOf(matrix.calendar[end]),
  availableAt: now,
  source: { provider: 'tdx', fallback: false },
  rows,
})

export function periodRankTable(matrix: Matrix, end: number, days: number, now: number): DatasetTable {
  const ranked = matrix.series
    .flatMap((series) => {
      const change = periodChange(series, end, days)
      return change === null ? [] : [{ series, change }]
    })
    .sort((a, b) => b.change - a.change)
  const rows = ranked.map(({ series, change }, at): DatasetRow => {
    let amount = 0
    for (let day = end - days + 1; day <= end; day++) amount += series.amount[day]
    return {
      rank: at + 1,
      symbol: series.ref,
      name: series.name,
      board: boardOfRef(series.ref),
      last: series.close[end],
      changePercent: round(change, 2),
      amount: Number.isFinite(amount) ? amount : null,
      startDate: matrix.calendar[end - days + 1],
      endDate: matrix.calendar[end],
    }
  })
  return tableOf({ matrix, end, now, dataset: 'cn.periodRank' }, rows)
}

export function rpsTable(matrix: Matrix, end: number, now: number): DatasetTable {
  const today = rpsAt(matrix, end)
  const before = end > 0 ? rpsAt(matrix, end - 1) : null
  const rows = matrix.series.flatMap((series): DatasetRow[] => {
    if (!valid(series.close[end])) return []
    const pick = (map: Map<string, number> | undefined) => map?.get(series.ref) ?? null
    return [
      {
        symbol: series.ref,
        name: series.name,
        board: boardOfRef(series.ref),
        st: /^\*?ST/.test(series.name),
        last: series.close[end],
        rps50: pick(today[50]),
        rps120: pick(today[120]),
        rps250: pick(today[250]),
        prevRps50: pick(before?.[50]),
        prevRps120: pick(before?.[120]),
        prevRps250: pick(before?.[250]),
        pricePosition: round(pricePosition(series, end), 2),
        endDate: matrix.calendar[end],
      },
    ]
  })
  return tableOf({ matrix, end, now, dataset: 'cn.rps' }, rows)
}

export function newHighTable(matrix: Matrix, end: number, now: number): DatasetTable {
  const rows = matrix.series
    .flatMap((series): { row: DatasetRow; change: number }[] => {
      // 日涨幅用 periodChange 自己查收盘与昨收有没有数，不靠 isNewHigh 判过的隐含前提挡 NaN（#2181 独立审）。
      const change = isNewHigh(series, end) === true ? periodChange(series, end, 1) : null
      if (change === null) return []
      return [
        {
          change,
          row: {
            symbol: series.ref,
            name: series.name,
            board: boardOfRef(series.ref),
            last: series.close[end],
            changePercent: round(change, 2),
            amount: Number.isFinite(series.amount[end]) ? series.amount[end] : null,
            endDate: matrix.calendar[end],
          },
        },
      ]
    })
    .sort((a, b) => b.change - a.change)
    .map((item) => item.row)
  return tableOf({ matrix, end, now, dataset: 'cn.newHigh' }, rows)
}

/** 当天的百日新高只数（情绪走势里的一列）；一只票都判不了（日线不够 100 天）是 null，不写 0。 */
export function newHighCount(matrix: Matrix, end: number): number | null {
  let count = 0
  let judged = 0
  for (const series of matrix.series) {
    const result = isNewHigh(series, end)
    if (result !== null) judged++
    if (result === true) count++
  }
  return judged > 0 ? count : null
}

/**
 * 由日线推算涨停、炸板、跌停与连板（#2495）。做法照 tick-stock-panel：不依赖上游只留约 30 天的涨停池，
 * 把全市场日线存在本机，按涨跌停规则自己判（它的 backend/app/price_limits.py 与 indicators/pipeline.py 的 limit_up_price、
 * consecutive_limit_ups，MIT，2026-11-30 读；只照做法，规则与取整用我们自己的 rulesFor / limitPrices，代码是自己写的）。
 * 口径：涨停 = 收盘 ≥ 涨停价；炸板 = 最高 ≥ 涨停价而收盘没封住；跌停 = 收盘 ≤ 跌停价；连板 = 到这一天为止连续涨停的天数，
 * 中间缺一天存档就断。涨跌幅按那一天、这只票的板块与简称取（ST 认的是存档里最晚那天的简称，戴帽摘帽当天前后会差）。
 * 新股：这只票在存档里头一次出现之后的前几个交易日不设涨跌幅（主板 5 天、北交所 1 天），按规则表的 noLimitListingDays 跳过；
 * 存档头一天（存下的最早那天）就在的票当成老股。跟交易所涨停池的差别：没有封单与首封时间，「一字」「回封」分不出，只有收盘结果。
 */
export type LimitStats = {
  limitUp: number
  limitDown: number
  broken: number
  sealRate: number | null
  maxStreak: number
  tier2Plus: number
  promote1to2: number | null
  promote2to3: number | null
  promote3plus: number | null
  prevLimitUpChange: number | null
  prevLimitUpRedRate: number | null
}

/** 这只票在这一天的涨跌停价；那天不设涨跌幅或没有数是 null。 */
export type LimitsOf = (series: Series, date: string, prevClose: number) => { up: number; down: number } | null

const STATE = { none: 0, up: 1, broken: 2, down: 3 } as const

/**
 * 每只票每一天收在哪（0 都不是或判不了、1 涨停、2 炸板、3 跌停），一次算好：情绪走势一次要几百天，逐天重判太慢。
 * noLimitDays 是上市头几天不设涨跌幅的天数。
 */
export function limitStates(matrix: Matrix, limitsOf: LimitsOf, noLimitDays: (series: Series) => number): Uint8Array[] {
  const firstStored = matrix.stored.indexOf(true)
  return matrix.series.map((series) => {
    const states = new Uint8Array(matrix.calendar.length)
    const first = series.close.findIndex((value) => valid(value))
    // 存档的头一天之后才出现的票是新上市的：头几个交易日不设涨跌幅。存档头一天就在的当成老股。
    const skipUntil = first > firstStored ? first + noLimitDays(series) : 0
    for (let at = Math.max(0, first); at < states.length; at++) {
      const close = series.close[at]
      const prev = series.prev[at]
      if (at < skipUntil || !valid(close) || !valid(prev)) continue
      const limits = limitsOf(series, matrix.calendar[at], prev)
      if (!limits) continue
      // 半分钱的容差：存档里的价是浮点，跟四舍五入到分的涨跌停价比。
      if (close >= limits.up - 0.005) states[at] = STATE.up
      else if (valid(series.high[at]) && series.high[at] >= limits.up - 0.005) states[at] = STATE.broken
      else if (close <= limits.down + 0.005) states[at] = STATE.down
    }
    return states
  })
}

const ratio = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null)

/** 一个交易日的涨停统计（cn.sentimentHistory 里涨停那几列）；这一天没存档是 null。states 是 limitStates 的结果。 */
export function limitStatsAt(matrix: Matrix, states: readonly Uint8Array[], end: number): LimitStats | null {
  if (!matrix.stored[end]) return null
  const streakAt = (row: Uint8Array, at: number) => {
    let streak = 0
    for (let i = at; i >= 0 && row[i] === STATE.up; i--) streak++
    return streak
  }
  let limitUp = 0
  let limitDown = 0
  let broken = 0
  let maxStreak = 0
  let tier2Plus = 0
  const hasPrev = end > 0 && matrix.stored[end - 1]
  const tiers = { one: [0, 0], two: [0, 0], three: [0, 0] } // [昨天这一档的只数, 今天接上的只数]
  const prevChanges: number[] = []
  for (const [index, series] of matrix.series.entries()) {
    const row = states[index]
    const now = row[end]
    if (now === STATE.up) limitUp++
    else if (now === STATE.broken) broken++
    else if (now === STATE.down) limitDown++
    const streak = now === STATE.up ? streakAt(row, end) : 0
    if (streak > maxStreak) maxStreak = streak
    if (streak >= 2) tier2Plus++
    if (!hasPrev) continue
    const before = streakAt(row, end - 1)
    if (before === 0) continue
    const tier = before === 1 ? tiers.one : before === 2 ? tiers.two : tiers.three
    tier[0]++
    if (now === STATE.up) tier[1]++
    const close = series.close[end]
    const prev = series.prev[end]
    if (valid(close) && valid(prev)) prevChanges.push((close / prev - 1) * 100)
  }
  return {
    limitUp,
    limitDown,
    broken,
    sealRate: ratio(limitUp, limitUp + broken),
    maxStreak,
    tier2Plus,
    promote1to2: hasPrev ? ratio(tiers.one[1], tiers.one[0]) : null,
    promote2to3: hasPrev ? ratio(tiers.two[1], tiers.two[0]) : null,
    promote3plus: hasPrev ? ratio(tiers.three[1], tiers.three[0]) : null,
    prevLimitUpChange:
      prevChanges.length > 0 ? prevChanges.reduce((sum, value) => sum + value, 0) / prevChanges.length : null,
    prevLimitUpRedRate: ratio(prevChanges.filter((value) => value > 0).length, prevChanges.length),
  }
}

/** 均线的天数（站上 20 日线比例）。 */
const MA_DAYS = 20
/** 大涨、大跌的界（%）：照 tick-stock-panel regime_builder._aggregate_daily 的 change_pct ≥ 0.03 / ≤ −0.03。 */
const STRONG_MOVE = 3

/** 一个交易日的市场环境读数（cn.regimeHistory，算法在市场包 cn-regime.ts）；这一天没存档是 null。指数涨幅由调用方给（日线存档里没有指数）。 */
export function regimeDayAt(
  matrix: Matrix,
  states: readonly Uint8Array[],
  end: number,
  indexChange: number | null,
): { metrics: RegimeMetrics; ladder: LadderCounts; broken: number; limitDown: number } | null {
  if (!matrix.stored[end]) return null
  const streakAt = (row: Uint8Array, at: number) => {
    let streak = 0
    for (let i = at; i >= 0 && row[i] === STATE.up; i--) streak++
    return streak
  }
  const changes: number[] = []
  let up = 0
  let strongUp = 0
  let strongDown = 0
  let limitUp = 0
  let broken = 0
  let limitDown = 0
  let maxStreak = 0
  const ladder = { firstBoard: 0, ge2: 0, ge3: 0, ge5: 0, promoPool: 0, promoOk: 0 }
  const rungs = new Set<number>()
  let aboveMa = 0
  let withMa = 0
  const hasPrev = end > 0 && matrix.stored[end - 1]
  for (const [index, series] of matrix.series.entries()) {
    const close = series.close[end]
    const prev = series.prev[end]
    if (valid(close) && valid(prev)) {
      const change = (close / prev - 1) * 100
      changes.push(change)
      if (change > 0) up++
      if (change >= STRONG_MOVE) strongUp++
      if (change <= -STRONG_MOVE) strongDown++
    }
    const row = states[index]
    const now = row[end]
    if (now === STATE.up) limitUp++
    else if (now === STATE.broken) broken++
    else if (now === STATE.down) limitDown++
    const streak = now === STATE.up ? streakAt(row, end) : 0
    if (streak > maxStreak) maxStreak = streak
    if (streak === 1) ladder.firstBoard++
    if (streak >= 2) {
      ladder.ge2++
      rungs.add(streak)
    }
    if (streak >= 3) ladder.ge3++
    if (streak >= 5) ladder.ge5++
    if (hasPrev && streakAt(row, end - 1) >= 1) {
      ladder.promoPool++
      if (now === STATE.up) ladder.promoOk++
    }
    // 站上 20 日线：20 天都有数（复权后连得上）才算进分母。
    if (valid(close) && end - MA_DAYS + 1 >= 0) {
      const factor = adjustment(series, end, MA_DAYS)
      let sum = 0
      let complete = true
      for (let k = 0; k < MA_DAYS; k++) {
        if (Number.isNaN(factor[k]) || !valid(series.close[end - k])) {
          complete = false
          break
        }
        sum += series.close[end - k] * factor[k]
      }
      if (complete) {
        withMa++
        if (close > sum / MA_DAYS) aboveMa++
      }
    }
  }
  const total = changes.length
  const sorted = [...changes].sort((a, b) => a - b)
  const median =
    total === 0 ? null : total % 2 === 1 ? sorted[(total - 1) / 2] : (sorted[total / 2 - 1] + sorted[total / 2]) / 2
  const share = (count: number) => (total > 0 ? (count / total) * 100 : null)
  return {
    metrics: {
      upShare: share(up),
      avgChange: total > 0 ? changes.reduce((sum, value) => sum + value, 0) / total : null,
      medianChange: median,
      strongUpShare: share(strongUp),
      strongDownShare: share(strongDown),
      limitUp,
      sealRate: limitUp + broken > 0 ? limitUp / (limitUp + broken) : null,
      maxStreak,
      indexChange,
      aboveMa20: withMa > 0 ? aboveMa / withMa : null,
    },
    ladder: { maxStreak, ...ladder, rungsFilled: rungs.size },
    broken,
    limitDown,
  }
}

const ORIGIN = {
  provider: 'tdx',
  official: false,
  note: 'Computed from the local archive of Tongdaxin end-of-day packages (public web data, not an official API); unadjusted prices chained by the exchange previous close',
}

export const dayBarsSpecs = (): DatasetSpec[] =>
  [CN_PERIOD_RANK, CN_RPS, CN_NEW_HIGH].map((definition) =>
    describeDataset(definition, { refresh: { kind: 'once' }, origin: ORIGIN }),
  )

/** 代码.交易所 → 板块（main、chinext、star、bse 等，同 cn.snapshot 的 board 列）。 */
function boardOfRef(ref: string): string | null {
  const [code, venue] = ref.split('.')
  return boardOf(venue as 'XSHG' | 'XSHE' | 'BJSE', code) ?? null
}
