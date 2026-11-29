// SPDX-License-Identifier: AGPL-3.0-only
// 由全市场日线存档（day-bars.ts）算区间涨跌、RPS、百日新高（#2167）。纯函数，不碰网络与文件。
// 口径（都是我们自定的，复盘吧的算法没公开，在界面与 PR 里写明「待核对」）：
// - 日涨幅 = 收 ÷ 昨收（昨收是交易所口径，除权除息后的参考价）；N 日涨幅 = 窗口里每一天的连乘 − 1。窗口里有一天没存档、或这只票那天没有行情，这只票这个窗口就没有数（null），
//   不跳过那天、不拿别的日子顶、不插值。
// - RPS：同一个窗口里有数的票按 N 日涨幅排序，RPS = 比它涨得少的票数 ÷（有数的票数 − 1）× 100（最弱 0、最强 100）；只有一只有数时不排名。
// - 价格调到同一口径：以终点那天的收盘为准，往前一天一天按交易所昨收换算（adjustment：调整后的价 = 当天价 × 系数）；中间断了（缺日）就到此为止，再往前的当没有。
// - 百日新高：终点那天收盘 ≥ 前 99 个交易日调整后收盘的最大值，100 天都有数才判。位置：终点收盘 ÷ 近 150 个交易日调整后最高价的最大值，150 天都有数才算。

import { boardOf } from '@katanaview/market/rules'
import {
  CN_NEW_HIGH,
  CN_PERIOD_RANK,
  CN_RPS,
  CN_SIGNAL_AUDIT,
  CN_SIGNAL_BOARDS,
  CN_SIGNAL_HISTORY,
  CN_SIGNAL_LOG,
  CN_SIGNAL_SAMPLES,
} from '@katanaview/market/wire/cn/history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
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
  low: Float64Array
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
    for (const [ref, name, open, high, low, close, prev, , amount] of file.rows) {
      let series = byRef.get(ref)
      if (!series) {
        const blank = () => new Float64Array(size).fill(Number.NaN)
        series = {
          ref,
          name,
          open: blank(),
          high: blank(),
          low: blank(),
          close: blank(),
          prev: blank(),
          amount: blank(),
        }
        byRef.set(ref, series)
      }
      // 同一天的简称以最晚那天为准（改名、戴帽）：文件按日期从早到晚读进来，后写的盖前面的。
      series.name = name
      series.open[at] = open
      series.high[at] = high
      series.low[at] = low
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

const ORIGIN = {
  provider: 'tdx',
  official: false,
  note: 'Computed from the local archive of Tongdaxin end-of-day packages (public web data, not an official API); unadjusted prices chained by the exchange previous close',
}

export const dayBarsSpecs = (): DatasetSpec[] =>
  [
    CN_PERIOD_RANK,
    CN_RPS,
    CN_NEW_HIGH,
    CN_SIGNAL_AUDIT,
    CN_SIGNAL_LOG,
    CN_SIGNAL_HISTORY,
    CN_SIGNAL_BOARDS,
    CN_SIGNAL_SAMPLES,
  ].map((definition) => describeDataset(definition, { refresh: { kind: 'once' }, origin: ORIGIN }))

/** 代码.交易所 → 板块（main、chinext、star、bse 等，同 cn.snapshot 的 board 列）。 */
export function boardOfRef(ref: string): string | null {
  const [code, venue] = ref.split('.')
  return boardOf(venue as 'XSHG' | 'XSHE' | 'BJSE', code) ?? null
}
