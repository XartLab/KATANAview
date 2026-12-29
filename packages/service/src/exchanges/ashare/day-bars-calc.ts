// SPDX-License-Identifier: AGPL-3.0-only
// 由全市场日线存档（day-bars.ts）算区间涨跌、RPS、百日新高（#2167）。纯函数，不碰网络与文件。
// 口径（都是我们自定的，复盘吧的算法没公开，在界面与 PR 里写明「待核对」）：
// - 日涨幅 = 收 ÷ 昨收（昨收是交易所口径，除权除息后的参考价）；N 日涨幅 = 窗口里每一天的连乘 − 1。窗口里有一天没存档、或这只票那天没有行情，这只票这个窗口就没有数（null），
//   不跳过那天、不拿别的日子顶、不插值。
// - RPS：同一个窗口里有数的票按 N 日涨幅排序，RPS = 比它涨得少的票数 ÷（有数的票数 − 1）× 100（最弱 0、最强 100）；只有一只有数时不排名。
// - 价格调到同一口径：以终点那天的收盘为准，往前一天一天按交易所昨收换算（adjustment：调整后的价 = 当天价 × 系数）；中间断了（缺日）就到此为止，再往前的当没有。
// - 百日新高：终点那天收盘 ≥ 前 99 个交易日调整后收盘的最大值，100 天都有数才判。位置：终点收盘 ÷ 近 150 个交易日调整后最高价的最大值，150 天都有数才算。

import { ashareEmotionDay, type AshareEmotionBar, type AshareEmotionDay } from '@katanaview/data-engine'
import type { Instrument } from '@katanaview/market/instruments'
import { boardOf, limitPrices, rulesFor, type Board } from '@katanaview/market/rules'
import {
  CN_EMOTION_STOCKS,
  CN_NEW_HIGH,
  CN_PERIOD_RANK,
  CN_RPS,
  CN_RPS_LISTED_DAYS,
  CN_RPS_POOL_DAYS,
  CN_RPS_PRESETS,
  type CnRpsPreset,
} from '@katanaview/market/wire/cn/history'
import { CN_FORMULA_COUNTS, CN_FORMULA_HITS } from '@katanaview/market/wire/cn/formulas'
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
  /** 存档里最晚那天的简称（显示用）。按交易日判 ST 等标记要用 nameAt：后来戴帽、改名不能改写往日（#2708 Codex P2，PIT）。 */
  name: string
  /** 简称的变动：从 at 那天（下标）起叫 name，按 at 从早到晚；第一项是这只票在存档里头一次出现那天。 */
  names: { at: number; name: string }[]
  open: Float64Array
  high: Float64Array
  low: Float64Array
  close: Float64Array
  prev: Float64Array
  /** 量（股）：选股公式（#2733）的量比、OBV 用。 */
  volume: Float64Array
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
  return drain(buildMatrixSteps(calendar, files))
}

const drain = <T>(steps: Generator<unknown, T>): T => {
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

/** 同 buildMatrix，每摆完一天交一次，给服务让事件循环用（#3465）。 */
export function* buildMatrixSteps(
  calendar: readonly string[],
  files: readonly DayFile[],
): Generator<undefined, Matrix> {
  const index = new Map(calendar.map((date, at) => [date, at]))
  const byRef = new Map<string, Series>()
  const stored = calendar.map(() => false)
  const size = calendar.length
  // 按日期从早到晚读：简称的变动表要按时间接得上（调用方给的次序不作数）。
  const ordered = [...files].sort((a, b) => a.date.localeCompare(b.date))
  for (const file of ordered) {
    const at = index.get(file.date)
    if (at === undefined) continue
    stored[at] = true
    for (const [ref, name, open, high, low, close, prev, volume, amount] of file.rows) {
      let series = byRef.get(ref)
      if (!series) {
        const blank = () => new Float64Array(size).fill(Number.NaN)
        series = {
          ref,
          name,
          names: [],
          open: blank(),
          high: blank(),
          low: blank(),
          close: blank(),
          prev: blank(),
          volume: blank(),
          amount: blank(),
        }
        byRef.set(ref, series)
      }
      // 显示用的简称以最晚那天为准（改名、戴帽）；每天的简称记在变动表里，按交易日判标记时用那天的。
      series.name = name
      if (series.names.at(-1)?.name !== name) series.names.push({ at, name })
      series.open[at] = open
      series.high[at] = high
      series.low[at] = low
      series.close[at] = close
      series.prev[at] = prev
      series.volume[at] = volume
      series.amount[at] = amount
    }
    yield
  }
  return { calendar: [...calendar], stored, series: [...byRef.values()].sort((a, b) => a.ref.localeCompare(b.ref)) }
}

const valid = (value: number) => Number.isFinite(value) && value > 0

/** 这只票在 at 那天（下标）的简称：变动表里不晚于那天的最后一项；比头一次出现还早时用头一个。 */
export function nameAt(series: Series, at: number): string {
  let name = series.names[0]?.name ?? series.name
  for (const item of series.names) {
    if (item.at > at) break
    name = item.name
  }
  return name
}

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
  // 系数的推法同 adjustment，这里边推边比、不另摆数组：全市场每只每天一次（#3465）。
  const { close, prev } = series
  const last = close[end]!
  if (end - NEW_HIGH_DAYS + 1 < 0 || !valid(last)) return null
  let factor = 1
  let best = -Infinity
  for (let k = 1; k < NEW_HIGH_DAYS; k++) {
    const before = close[end - k]!
    const today = prev[end - k + 1]!
    if (!valid(before) || !valid(today)) return null
    factor = (factor * today) / before
    best = Math.max(best, before * factor)
  }
  return last >= best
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

/**
 * 某一天三条线的 RPS，按 matrix.series 的次序摆成数组（没有数是 NaN）。池回溯一次要 31 天，每天一次全市场排序（5500 只票实测约 0.7 秒），
 * 所以按存档矩阵记下来：换阈值套、再开一次工具不重算；矩阵换了（存档多了一天）就是新的一份。一天三个 Float64Array，31 天约 4 MB。
 */
const rpsDayCache = new WeakMap<Matrix, Map<number, Float64Array[]>>()
export function rpsDay(matrix: Matrix, at: number): Float64Array[] {
  let cache = rpsDayCache.get(matrix)
  if (!cache) {
    cache = new Map()
    rpsDayCache.set(matrix, cache)
  }
  let day = cache.get(at)
  if (!day) {
    const maps = rpsAt(matrix, at)
    day = RPS_WINDOWS.map((window) =>
      Float64Array.from(matrix.series, (series) => maps[window].get(series.ref) ?? Number.NaN),
    )
    cache.set(at, day)
  }
  return day
}

/**
 * 池回溯（#2674）：第 index 只票最近 CN_RPS_POOL_DAYS + 1 个交易日每天几条线红，一天一个字（0–3），判不了写「-」：
 * 那天没存档、这只票那天没有行情、或三条线都没有数。
 */
function redHistoryOf(
  matrix: Matrix,
  index: number,
  from: number,
  days: readonly (Float64Array[] | null)[],
  limits: readonly [number, number, number],
): string {
  const series = matrix.series[index]
  let out = ''
  for (const [offset, day] of days.entries()) {
    const at = from + offset
    if (day === null || !valid(series.close[at])) {
      out += '-'
      continue
    }
    let known = 0
    let red = 0
    for (let line = 0; line < RPS_WINDOWS.length; line++) {
      const value = day[line][index]
      if (Number.isNaN(value)) continue
      known++
      if (value >= limits[line]) red++
    }
    out += known === 0 ? '-' : String(red)
  }
  return out
}

const DAY_MS = 86_400_000
const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS)

/**
 * 上市满不满 365 个自然日（#2674，判法同 #2668 竞价的上市日：存档里头一次有行情那天）：
 * 头一次出现在存档头一天之后的，那天当上市日；存档头一天就在的，只知道不晚于那天——那天离终点已满 365 天是 yes，不满是 unknown。
 */
export function listedFor(
  matrix: Matrix,
  series: Series,
  end: number,
): { listed365: 'yes' | 'no' | 'unknown'; firstDate: string | null } {
  const first = series.close.findIndex((value) => valid(value))
  const archiveStart = matrix.stored.indexOf(true)
  if (first < 0 || archiveStart < 0 || first > end) return { listed365: 'unknown', firstDate: null }
  const firstDate = matrix.calendar[first]
  const age = dayNumber(matrix.calendar[end]) - dayNumber(firstDate)
  if (age >= CN_RPS_LISTED_DAYS) return { listed365: 'yes', firstDate }
  return { listed365: first > archiveStart ? 'no' : 'unknown', firstDate }
}

export function rpsTable(matrix: Matrix, end: number, now: number, preset: CnRpsPreset = 'refined'): DatasetTable {
  const today = rpsAt(matrix, end)
  const before = end > 0 ? rpsAt(matrix, end - 1) : null
  // 池回溯要从 end − 30 到 end 每天的 RPS；没存档的那天（或在日历开头之前）是 null。
  const from = end - CN_RPS_POOL_DAYS
  const days = Array.from({ length: CN_RPS_POOL_DAYS + 1 }, (_, offset) => {
    const at = from + offset
    return at >= 0 && matrix.stored[at] ? rpsDay(matrix, at) : null
  })
  const limits = CN_RPS_PRESETS[preset]
  const rows = matrix.series.flatMap((series, index): DatasetRow[] => {
    const redHistory = redHistoryOf(matrix, index, from, days, limits)
    // 终点那天没行情（停牌、退市前）的票：今天的列都是空的，但池回溯里往日有数的照样给出来（#2678 评审）——
    // 情绪表按往日逐天数家数，丢掉它们会漏算、而且同一天的家数随选的终点变（幸存者偏差）。今天的个股列表由界面按「今天判不了」排除。
    if (!valid(series.close[end]) && !/[0-3]/.test(redHistory)) return []
    const pick = (map: Map<string, number> | undefined) => map?.get(series.ref) ?? null
    const traded = valid(series.close[end])
    return [
      {
        symbol: series.ref,
        name: series.name,
        board: boardOfRef(series.ref),
        st: /^\*?ST/.test(series.name),
        last: traded ? series.close[end] : null,
        rps50: pick(today[50]),
        rps120: pick(today[120]),
        rps250: pick(today[250]),
        prevRps50: pick(before?.[50]),
        prevRps120: pick(before?.[120]),
        prevRps250: pick(before?.[250]),
        pricePosition: round(pricePosition(series, end), 2),
        endDate: matrix.calendar[end],
        redHistory,
        ...listedFor(matrix, series, end),
      },
    ]
  })
  return tableOf({ matrix, end, now, dataset: 'cn.rps' }, rows)
}

export function newHighTable(
  matrix: Matrix,
  end: number,
  now: number,
  judged: readonly (boolean | null)[] = newHighJudged(matrix, end),
): DatasetTable {
  const rows = matrix.series
    .flatMap((series, index): { row: DatasetRow; change: number }[] => {
      // 日涨幅用 periodChange 自己查收盘与昨收有没有数，不靠 isNewHigh 判过的隐含前提挡 NaN（#2181 独立审）。
      const change = judged[index] === true ? periodChange(series, end, 1) : null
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

/** 每只票这一天是不是百日新高（按 matrix.series 的次序）：家数与明细共用这一次判定。 */
export function newHighJudged(matrix: Matrix, end: number): (boolean | null)[] {
  return matrix.series.map((series) => isNewHigh(series, end))
}

/** 当天的百日新高只数（情绪走势里的一列）；一只票都判不了（日线不够 100 天）是 null，不写 0。 */
export function newHighCount(
  matrix: Matrix,
  end: number,
  judged: readonly (boolean | null)[] = newHighJudged(matrix, end),
): number | null {
  return judged.every((result) => result === null) ? null : judged.filter((result) => result === true).length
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
  maxStreak: number | null
  tier2Plus: number
  promote1to2: number | null
  promote2to3: number | null
  promote3plus: number | null
  prevLimitUpChange: number | null
  prevLimitUpRedRate: number | null
}

/** 这只票在这一天的涨跌停价；那天不设涨跌幅或没有数是 null。 */
export type LimitsOf = (series: Series, date: string, prevClose: number) => { up: number; down: number } | null

export const STATE = { none: 0, up: 1, broken: 2, down: 3 } as const

/**
 * 每只票每一天收在哪（0 都不是或判不了、1 涨停、2 炸板、3 跌停），一次算好：情绪走势一次要几百天，逐天重判太慢。
 * noLimitDays 是上市头几天不设涨跌幅的天数。
 */
/**
 * 这只票到哪一天（下标，不含）为止不设涨跌幅：存档的头一天之后才出现的票是新上市的，头 noLimitDays 个交易日不设；
 * 存档头一天就在的当成老股（0）。涨停推算与情绪曲线（#2703）共用这一个判法。
 */
export function noLimitUntil(matrix: Matrix, series: Series, noLimitDays: (series: Series) => number): number {
  const firstStored = matrix.stored.indexOf(true)
  const first = series.close.findIndex((value) => valid(value))
  return first > firstStored ? first + noLimitDays(series) : 0
}

export function limitStates(matrix: Matrix, limitsOf: LimitsOf, noLimitDays: (series: Series) => number): Uint8Array[] {
  return drain(limitStateSteps(matrix, limitsOf, noLimitDays))
}

/** 同 limitStates，每判完一只交一次。 */
export function* limitStateSteps(
  matrix: Matrix,
  limitsOf: LimitsOf,
  noLimitDays: (series: Series) => number,
): Generator<undefined, Uint8Array[]> {
  const all: Uint8Array[] = []
  for (const series of matrix.series) {
    const states = new Uint8Array(matrix.calendar.length)
    const first = series.close.findIndex((value) => valid(value))
    const skipUntil = noLimitUntil(matrix, series, noLimitDays)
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
    all.push(states)
    yield
  }
  return all
}

const ratio = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null)

/** 到 at 这一天为止连续收涨停的天数；中间缺一天存档就断。 */
function streakAt(row: Uint8Array, at: number): number {
  let streak = 0
  for (let i = at; i >= 0 && row[i] === STATE.up; i--) streak++
  return streak
}

/** 一个交易日的涨停统计（cn.sentimentHistory 里涨停那几列）；这一天没存档是 null。states 是 limitStates 的结果。 */
export function limitStatsAt(matrix: Matrix, states: readonly Uint8Array[], end: number): LimitStats | null {
  if (!matrix.stored[end]) return null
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
    // 最长连板往前一天没有存档，只知道至少连了几板。
    maxStreak: maxStreak > 0 && !matrix.stored[end - maxStreak] ? null : maxStreak,
    tier2Plus,
    promote1to2: hasPrev ? ratio(tiers.one[1], tiers.one[0]) : null,
    promote2to3: hasPrev ? ratio(tiers.two[1], tiers.two[0]) : null,
    promote3plus: hasPrev ? ratio(tiers.three[1], tiers.three[0]) : null,
    prevLimitUpChange:
      prevChanges.length > 0 ? prevChanges.reduce((sum, value) => sum + value, 0) / prevChanges.length : null,
    prevLimitUpRedRate: ratio(prevChanges.filter((value) => value > 0).length, prevChanges.length),
  }
}

const VENUE: Record<Board, string> = { main: 'XSHG', chinext: 'XSHE', star: 'XSHG', bse: 'BJSE' }
/** 问过的（板块、ST、日期）→ 涨跌幅（%）：规则表是写死的数据，回算几百天、每天几千只票，不记会慢。满了整个清空。 */
const percentCache = new Map<string, number | null>()
const PERCENT_CACHE_MAX = 4096

/** 这块板、带不带 ST，在这一天的涨跌幅限制（%），问规则表；没有是 null。 */
export function cnLimitPercent(board: Board, st: boolean, date: string): number | null {
  const key = `${board}|${st}|${date}`
  if (percentCache.has(key)) return percentCache.get(key) ?? null
  const instrument = { venue: VENUE[board], board, flags: st ? ['st'] : [], kind: 'stock' } as unknown as Instrument
  const percent = rulesFor(instrument, Date.parse(`${date}T04:00:00Z`))?.priceLimitPercent ?? null
  if (percentCache.size >= PERCENT_CACHE_MAX) percentCache.clear()
  percentCache.set(key, percent)
  return percent
}

/** A 股股票的最小价位（元），同 rules-cn.ts。 */
const TICK = 0.01
const BOARDS: readonly string[] = ['main', 'chinext', 'star', 'bse']

/**
 * 情绪曲线的一天：end 那天的全市场日线加昨日连板数交给 data-engine（ashare/emotion.rs）。涨跌幅限制与涨跌停价在这里按规则表给（那天的简称判 ST，PIT）。
 * 只读 end 那天与之前的格子；前一天没有存档时昨日连板不知道（null），不当 0。end 那天没存档是 null。
 */
export function emotionAt(
  matrix: Matrix,
  states: readonly Uint8Array[],
  end: number,
  noLimitDays: (series: Series) => number,
): AshareEmotionDay | null {
  if (!matrix.stored[end]) return null
  const date = matrix.calendar[end]!
  const knownYesterday = end > 0 && matrix.stored[end - 1]
  const cell = (values: Float64Array) => (valid(values[end]) ? values[end] : null)
  const bars = matrix.series.flatMap((series, index): AshareEmotionBar[] => {
    const board = boardOfRef(series.ref)
    if (!board || !BOARDS.includes(board)) return []
    const name = nameAt(series, end)
    const prevClose = cell(series.prev)
    const percent =
      end < noLimitUntil(matrix, series, noLimitDays) ? null : cnLimitPercent(board as Board, /^\*?ST/.test(name), date)
    const limits =
      percent !== null && prevClose !== null ? limitPrices({ priceLimitPercent: percent }, prevClose, TICK) : null
    return [
      {
        symbol: series.ref,
        name,
        board,
        limitPercent: limits ? percent : null,
        limitUp: limits?.up ?? 0,
        limitDown: limits?.down ?? 0,
        prevClose,
        high: cell(series.high),
        low: cell(series.low),
        close: cell(series.close),
        prevStreak: knownYesterday ? streakAt(states[index]!, end - 1) : null,
      },
    ]
  })
  return ashareEmotionDay(bars)
}

/** 情绪曲线明细表 cn.emotionStocks：end 那天计入的票，一只一行。 */
export function emotionStocksTable(day: AshareEmotionDay, matrix: Matrix, end: number, now: number): DatasetTable {
  const date = matrix.calendar[end]!
  return tableOf(
    { matrix, end, now, dataset: CN_EMOTION_STOCKS.id },
    day.members.map((member): DatasetRow => ({ ...member, prevStreak: member.prevStreak ?? null, date })),
  )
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
  [CN_PERIOD_RANK, CN_RPS, CN_NEW_HIGH, CN_EMOTION_STOCKS, CN_FORMULA_HITS, CN_FORMULA_COUNTS].map((definition) =>
    describeDataset(definition, { refresh: { kind: 'once' }, origin: ORIGIN }),
  )

/** 代码.交易所 → 板块（main、chinext、star、bse 等，同 cn.snapshot 的 board 列）。 */
export function boardOfRef(ref: string): string | null {
  const [code, venue] = ref.split('.')
  return boardOf(venue as 'XSHG' | 'XSHE' | 'BJSE', code) ?? null
}
