// SPDX-License-Identifier: AGPL-3.0-only
// 信号对账（#2461）：由全市场日线存档（day-bars-calc.ts 的矩阵）判每天每只票中了哪几类信号，再看信号之后实际怎么走。纯函数，不碰网络与文件。
// 功能照 Borearis 短线信号页（https://borearis.com/market/short/ ，2026-11-29 读：信号流水、各类别的赚钱比例与样本数、口径公开），
// 它对自己发的信号对账；这里对全市场的规则信号对账。口径是我们自定的，写在 market wire/cn/history.ts 的 CN_SIGNAL_AUDIT 上，这里只写怎么算：
// - 涨跌停价：limitPrices（market rules），涨跌幅用 rulesFor 按板块、风险警示与那一天的日期取（主板 ST 2026-07-06 前后不同）。风险警示按最晚那天的简称认
//   （存档不留每天的简称沿革，同 cn.rps），所以中途摘帽、戴帽的票在变更前的日子会按今天的幅度判。新股不设涨跌幅的头几天存档里认不出（没有上市日期的来源），
//   那几天按有涨跌幅判，收盘碰巧等于算出来的价才会误中。
// - 价格相等按「分」比（四舍五入到 0.01），不拿浮点直接比。
// - 收益：买入价是信号次日开盘；持有到第 k 个交易日收盘的收益 =（买入日收 ÷ 买入日开）× 之后每天（收 ÷ 昨收）连乘 − 1，除权日不失真。

import { flagsOf, limitPrices, rulesFor } from '@katanaview/market/rules'
import type { Instrument } from '@katanaview/market/instruments'
import { CN_SIGNALS, type CnSignal } from '@katanaview/market/wire/cn/history'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { boardOfRef, isNewHigh, type Matrix, type Series } from './day-bars-calc.ts'
import { closeOf } from './pools.ts'

/** 样本数到这个数才算够：取自参考页「至少 30 则才列入排行」（Borearis，2026-11-29 读）。 */
export const MIN_SAMPLES = 30
/** 长的那一档持有几个交易日：一周五个交易日。 */
export const LONG_HOLD_DAYS = 5
/** A 股股票的最小变动价位（深交所《交易规则（2026年修订）》3.3.11：股票 0.01 元），同 market rules-cn.ts 的 SH_SZ_RULES。 */
const TICK = 0.01

const valid = (value: number) => Number.isFinite(value) && value > 0
const cents = (value: number) => Math.round(value * 100)
const round = (value: number | null, digits: number) =>
  value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits

type Limits = { up: number; down: number } | null

/** 一只票的涨跌幅随日期变（主板 ST），按日期缓存；键是矩阵的下标。 */
function limitsOf(matrix: Matrix, series: Series): (at: number) => Limits {
  const [code, venue] = series.ref.split('.')
  const board = boardOfRef(series.ref)
  // rulesFor 只读 venue、board、flags、kind 与品种覆盖；这里没有完整的品种定义，只给它读得到的这几项。
  const instrument = {
    venue,
    code,
    symbol: code,
    ref: series.ref,
    board,
    flags: flagsOf(series.name),
  } as unknown as Instrument
  const percents = new Map<string, number | null>()
  return (at) => {
    if (at < 0 || !valid(series.prev[at])) return null
    const date = matrix.calendar[at]
    let percent = percents.get(date)
    if (percent === undefined) {
      // 北京时间那天中午：只为了让 rulesFor 落在这个交易日上。
      percent = rulesFor(instrument, Date.parse(`${date}T12:00:00+08:00`))?.priceLimitPercent ?? null
      percents.set(date, percent)
    }
    return percent === null ? null : limitPrices({ priceLimitPercent: percent }, series.prev[at], TICK)
  }
}

/** 这只票在 at 那天收盘封没封涨停；那天没有行情或没有涨跌幅是 null。 */
const sealedAt = (series: Series, at: number, limits: (at: number) => Limits): boolean | null => {
  if (at < 0 || !valid(series.close[at])) return null
  const limit = limits(at)
  return limit === null ? null : cents(series.close[at]) === cents(limit.up)
}

/** at 那天这只票中了哪几类信号。那天没有行情的不判；首板与连板要前一个交易日有行情才分得清，没有就两类都不记。 */
export function signalsAt(matrix: Matrix, series: Series, at: number, limits = limitsOf(matrix, series)): CnSignal[] {
  if (!valid(series.close[at]) || !valid(series.high[at])) return []
  const out: CnSignal[] = []
  const limit = limits(at)
  if (limit) {
    const sealed = cents(series.close[at]) === cents(limit.up)
    if (sealed) {
      const before = sealedAt(series, at - 1, limits)
      if (before === true) out.push('streak')
      else if (before === false) out.push('firstBoard')
    } else if (cents(series.high[at]) === cents(limit.up)) out.push('broken')
    if (cents(series.close[at]) === cents(limit.down)) out.push('limitDown')
  }
  if (isNewHigh(series, at) === true) out.push('newHigh')
  return out
}

export type Outcome =
  /** 买入日没有行情（停牌、存档缺那天）。 */
  | { status: 'noQuote' }
  /** 一字涨停：开 = 高 = 低 = 涨停价，买不进。 */
  | { status: 'unfilled' }
  | {
      status: 'filled'
      entry: number
      /** 买入日收盘相对买入价（%）。 */
      day: number
      /** 持有到第 k 个交易日收盘（%）；窗口越过终点或缺日线是 null。 */
      hold: (days: number) => number | null
    }

/** 信号在 at 那天触发，次一交易日开盘买入的结果；end 是矩阵里算到哪一天。at 已经是最后一天时没有买入日，是 null。 */
export function outcomeOf(
  matrix: Matrix,
  series: Series,
  at: number,
  end: number,
  limits: (at: number) => Limits,
): Outcome | null {
  const buy = at + 1
  if (buy > end) return null
  const { open, high, low, close, prev } = series
  if (!valid(open[buy]) || !valid(high[buy]) || !valid(low[buy]) || !valid(close[buy])) return { status: 'noQuote' }
  const limit = limits(buy)
  if (
    limit &&
    cents(open[buy]) === cents(limit.up) &&
    cents(high[buy]) === cents(low[buy]) &&
    cents(low[buy]) === cents(limit.up)
  )
    return { status: 'unfilled' }
  const first = close[buy] / open[buy]
  return {
    status: 'filled',
    entry: open[buy],
    day: (first - 1) * 100,
    hold: (days) => {
      if (buy + days > end) return null
      let product = first
      for (let day = buy + 1; day <= buy + days; day++) {
        if (!valid(close[day]) || !valid(prev[day])) return null
        product *= close[day] / prev[day]
      }
      return (product - 1) * 100
    },
  }
}

/** 一则信号：哪只票、哪一天、之后怎么走。收益是 %；买入日没有行情或一字买不进的没有收益，窗口越过终点或缺日线的那一档是 null。 */
export type Sample = {
  series: Series
  at: number
  outcome: Outcome['status'] | null
  entry: number | null
  day: number | null
  short: number | null
  long: number | null
}

export type Scan = Record<CnSignal, Sample[]>

/** 到 end 为止全市场每一则信号，按信号分开、按日期从早到晚。全市场 × 每一天只判这一遍，各张表都从它出（调用方按矩阵与终点缓存）。 */
export function scanSignals(matrix: Matrix, end: number): Scan {
  const scan = Object.fromEntries(CN_SIGNALS.map((signal) => [signal, [] as Sample[]])) as Scan
  for (const series of matrix.series) {
    const limits = limitsOf(matrix, series)
    for (let at = 0; at <= end; at++) {
      if (!matrix.stored[at]) continue
      const signals = signalsAt(matrix, series, at, limits)
      if (signals.length === 0) continue
      const outcome = outcomeOf(matrix, series, at, end, limits)
      const filled = outcome?.status === 'filled' ? outcome : null
      const sample: Sample = {
        series,
        at,
        outcome: outcome?.status ?? null,
        entry: filled?.entry ?? null,
        day: filled?.day ?? null,
        short: filled?.hold(1) ?? null,
        long: filled?.hold(LONG_HOLD_DAYS) ?? null,
      }
      for (const signal of signals) scan[signal].push(sample)
    }
  }
  for (const signal of CN_SIGNALS) scan[signal].sort((a, b) => a.at - b.at)
  return scan
}

const mean = (values: readonly number[]) =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length

/** 一批样本的账：样本数（持有 1 日有数的）、赚钱比例、平均收益、盈亏比、买不进的则数。 */
function tally(samples: readonly Sample[]) {
  const short = samples.flatMap((sample) => (sample.short === null ? [] : [sample.short]))
  const long = samples.flatMap((sample) => (sample.long === null ? [] : [sample.long]))
  const win = mean(short.filter((value) => value > 0))
  const loss = mean(short.filter((value) => value < 0))
  return {
    samples: short.length,
    enough: short.length >= MIN_SAMPLES,
    winRate: short.length === 0 ? null : round((short.filter((value) => value > 0).length / short.length) * 100, 2),
    avgReturn1: round(mean(short), 2),
    avgReturn5: round(mean(long), 2),
    samples5: long.length,
    payoff: win === null || loss === null ? null : round(win / Math.abs(loss), 2),
    unfilled: samples.filter((sample) => sample.outcome === 'unfilled').length,
  }
}

/** 到 end 为止每类信号的账：今天触发几只、历史样本、赚钱比例、平均收益、盈亏比。 */
export function signalAuditRows(matrix: Matrix, end: number, scan = scanSignals(matrix, end)): DatasetRow[] {
  return CN_SIGNALS.map((signal): DatasetRow => ({
    signal,
    count: scan[signal].filter((sample) => sample.at === end).length,
    ...tally(scan[signal]),
    endDate: matrix.calendar[end],
  }))
}

/**
 * 一类信号逐日的账：最近 days 个存了档的交易日，一天一行、从早到晚；那天触发的那一批之后怎么走。没有触发的日子行照样在（count 是 0，比例与收益是 null），
 * 没存档的日子没有行（不知道那天有没有）。最近几天的那一批还没到能卖的那天，比例与收益是 null，不写 0。
 */
export function signalHistoryRows(
  matrix: Matrix,
  end: number,
  signal: CnSignal,
  days: number,
  scan = scanSignals(matrix, end),
): DatasetRow[] {
  const byDay = new Map<number, Sample[]>()
  for (const sample of scan[signal]) {
    const list = byDay.get(sample.at)
    if (list) list.push(sample)
    else byDay.set(sample.at, [sample])
  }
  const rows: DatasetRow[] = []
  for (let at = end; at >= 0 && rows.length < days; at--) {
    if (!matrix.stored[at]) continue
    const samples = byDay.get(at) ?? []
    const { samples: settled, winRate, avgReturn1, avgReturn5, unfilled } = tally(samples)
    rows.push({
      date: matrix.calendar[at],
      signal,
      count: samples.length,
      settled,
      unfilled,
      winRate,
      avgReturn1,
      avgReturn5,
    })
  }
  return rows.reverse()
}

/** 一类信号按交易所分板拆开的账（主板、创业板、科创板、北交所），到 end 为止；没有样本的板不出行。 */
export function signalBoardRows(
  matrix: Matrix,
  end: number,
  signal: CnSignal,
  scan = scanSignals(matrix, end),
): DatasetRow[] {
  const byBoard = new Map<string, Sample[]>()
  for (const sample of scan[signal]) {
    const board = boardOfRef(sample.series.ref) ?? 'other'
    const list = byBoard.get(board)
    if (list) list.push(sample)
    else byBoard.set(board, [sample])
  }
  return [...byBoard]
    .map(([board, samples]): DatasetRow => ({
      board,
      signal,
      triggered: samples.length,
      ...tally(samples),
      endDate: matrix.calendar[end],
    }))
    .sort((a, b) => (b.samples as number) - (a.samples as number))
}

/** 一类信号在 at 那天触发的每一则与它之后的结果（到 end 为止知道的）；按持有 1 日从高到低，还没有数的排后面。 */
export function signalSampleRows(
  matrix: Matrix,
  end: number,
  signal: CnSignal,
  at: number,
  scan = scanSignals(matrix, end),
): DatasetRow[] {
  return scan[signal]
    .filter((sample) => sample.at === at)
    .map((sample): DatasetRow => ({
      symbol: sample.series.ref,
      name: sample.series.name,
      board: boardOfRef(sample.series.ref),
      signal,
      // 信号在最后一天：买入日还没到。
      status: sample.outcome ?? 'pending',
      entry: sample.entry,
      dayReturn: round(sample.day, 2),
      return1: round(sample.short, 2),
      return5: round(sample.long, 2),
      signalDate: matrix.calendar[sample.at],
      endDate: matrix.calendar[end],
    }))
    .sort((a, b) => ((b.return1 as number | null) ?? -Infinity) - ((a.return1 as number | null) ?? -Infinity))
}

/** end 的前一个存了档的日历日触发的信号，在 end 那天的结果；前一个交易日没存档是 null（调用方写原因）。 */
export function signalLogRows(matrix: Matrix, end: number, scan = scanSignals(matrix, end)): DatasetRow[] | null {
  const at = end - 1
  if (at < 0 || !matrix.stored[at]) return null
  const rows: DatasetRow[] = []
  for (const signal of CN_SIGNALS)
    for (const sample of scan[signal]) {
      if (sample.at !== at || sample.outcome === null) continue
      rows.push({
        symbol: sample.series.ref,
        name: sample.series.name,
        board: boardOfRef(sample.series.ref),
        signal,
        status: sample.outcome,
        entry: sample.entry,
        last: valid(sample.series.close[end]) ? sample.series.close[end] : null,
        changePercent: round(sample.day, 2),
        signalDate: matrix.calendar[at],
        endDate: matrix.calendar[end],
      })
    }
  const order = new Map<CnSignal, number>(CN_SIGNALS.map((signal, index) => [signal, index]))
  return rows.sort(
    (a, b) =>
      order.get(a.signal as CnSignal)! - order.get(b.signal as CnSignal)! ||
      ((b.changePercent as number | null) ?? -Infinity) - ((a.changePercent as number | null) ?? -Infinity),
  )
}

const tableOf = (matrix: Matrix, end: number, now: number, dataset: string, rows: DatasetRow[]): DatasetTable => ({
  dataset,
  asOf: closeOf(matrix.calendar[end]),
  availableAt: now,
  source: { provider: 'tdx', fallback: false },
  rows,
})

export const signalTable = (matrix: Matrix, end: number, now: number, dataset: string, rows: DatasetRow[]) =>
  tableOf(matrix, end, now, dataset, rows)
