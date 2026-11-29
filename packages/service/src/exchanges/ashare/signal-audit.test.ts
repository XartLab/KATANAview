// SPDX-License-Identifier: AGPL-3.0-only
// 信号对账（#2461）：信号怎么判、买不买得进、收益怎么连乘、哪些不进样本。数是手写的小矩阵，不连外网。
import { describe, expect, it } from 'vite-plus/test'
import type { DayFile, DayRow } from './day-bars.ts'
import { buildMatrix } from './day-bars-calc.ts'
import {
  MIN_SAMPLES,
  outcomeOf,
  signalAuditRows,
  signalBoardRows,
  signalHistoryRows,
  signalLogRows,
  signalSampleRows,
  signalsAt,
} from './signal-audit.ts'

const MAIN = '600001.XSHG'
const DAYS = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24']

/** 一天里的一只票：[开, 高, 低, 收, 昨收]。 */
type Bar = [number, number, number, number, number]
const row = (ref: string, [open, high, low, close, prev]: Bar, name = 'Stock'): DayRow => [
  ref,
  name,
  open,
  high,
  low,
  close,
  prev,
  1e6,
  1e8,
]
const matrixOf = (bars: (Bar | null)[], options: { ref?: string; name?: string; days?: string[] } = {}) => {
  const days = options.days ?? DAYS
  const files: DayFile[] = days.slice(0, bars.length).map((date, at) => ({
    date,
    rows: bars[at] ? [row(options.ref ?? MAIN, bars[at], options.name)] : [],
  }))
  return buildMatrix(days.slice(0, bars.length), files)
}
const at = (matrix: ReturnType<typeof buildMatrix>, day: number) => signalsAt(matrix, matrix.series[0]!, day)

describe('信号怎么判', () => {
  it('主板 10%：收盘在涨停价是封板，前一天没封是首板、封了是连板', () => {
    const matrix = matrixOf([
      [10, 10.2, 9.9, 10, 10],
      [10, 11, 10, 11, 10],
      [11.5, 12.1, 11.4, 12.1, 11],
    ])
    expect(at(matrix, 0)).toEqual([])
    expect(at(matrix, 1)).toEqual(['firstBoard'])
    expect(at(matrix, 2)).toEqual(['streak'])
  })

  it('最高触及涨停价、收盘没封住是炸板；收盘在跌停价是跌停', () => {
    const matrix = matrixOf([
      [10, 10, 10, 10, 10],
      [10, 11, 10, 10.6, 10],
      [10, 10.1, 9.54, 9.54, 10.6],
    ])
    expect(at(matrix, 1)).toEqual(['broken'])
    expect(at(matrix, 2)).toEqual(['limitDown'])
  })

  it('封板那天的前一个交易日没有行情：首板还是连板分不清，两类都不记', () => {
    const matrix = matrixOf([null, [10, 11, 10, 11, 10]])
    expect(at(matrix, 1)).toEqual([])
  })

  it('创业板 20%：涨 10% 不算封板', () => {
    const matrix = matrixOf(
      [
        [10, 10, 10, 10, 10],
        [10, 11, 10, 11, 10],
        [11, 13.2, 11, 13.2, 11],
      ],
      { ref: '300001.XSHE' },
    )
    expect(at(matrix, 1)).toEqual([])
    expect(at(matrix, 2)).toEqual(['firstBoard'])
  })

  it('主板 ST 的涨跌幅随日期变：2026-07-06 之前 5%，之后 10%', () => {
    const bars: Bar[] = [
      [10, 10, 10, 10, 10],
      [10, 10.5, 10, 10.5, 10],
    ]
    const before = matrixOf(bars, { name: 'ST Stock', days: ['2026-07-02', '2026-07-03'] })
    expect(at(before, 1)).toEqual(['firstBoard'])
    const after = matrixOf(bars, { name: 'ST Stock', days: ['2026-11-16', '2026-11-17'] })
    expect(at(after, 1)).toEqual([])
  })
})

describe('信号之后怎么走', () => {
  const limits = () => null
  it('次日开盘买入，持有 1 日 =（买入日收 ÷ 开）×（下一日收 ÷ 昨收）− 1', () => {
    const matrix = matrixOf([
      [10, 10, 10, 10, 10],
      [10, 10.5, 10, 10.5, 10],
      [10.5, 10.8, 10.4, 10.71, 10.5],
    ])
    const outcome = outcomeOf(matrix, matrix.series[0]!, 0, 2, limits)
    expect(outcome?.status).toBe('filled')
    if (outcome?.status !== 'filled') return
    expect(outcome.entry).toBe(10)
    expect(outcome.day).toBeCloseTo(5, 6)
    expect(outcome.hold(1)).toBeCloseTo(7.1, 6)
    // 第 5 日越过了终点：没有数，不拿最后一天顶。
    expect(outcome.hold(5)).toBeNull()
  })

  it('除权那天按交易所昨收连乘，不会被算成大跌', () => {
    const matrix = matrixOf([
      [10, 10, 10, 10, 10],
      [10, 10.5, 10, 10.5, 10],
      // 十送十：昨收 5.25，收盘 5.25，当天其实平盘。
      [5.25, 5.3, 5.2, 5.25, 5.25],
    ])
    const outcome = outcomeOf(matrix, matrix.series[0]!, 0, 2, limits)
    expect(outcome?.status === 'filled' && outcome.hold(1)).toBeCloseTo(5, 6)
  })

  it('持有的窗口里缺一天日线：这一则没有数', () => {
    const matrix = matrixOf([[10, 10, 10, 10, 10], [10, 10.5, 10, 10.5, 10], null, [10.5, 10.6, 10.4, 10.5, 10.5]])
    const outcome = outcomeOf(matrix, matrix.series[0]!, 0, 3, limits)
    expect(outcome?.status === 'filled' && outcome.hold(1)).toBeNull()
  })

  it('买入日没有行情是 noQuote；信号在最后一天没有买入日', () => {
    const matrix = matrixOf([[10, 10, 10, 10, 10], null])
    expect(outcomeOf(matrix, matrix.series[0]!, 0, 1, limits)).toEqual({ status: 'noQuote' })
    expect(outcomeOf(matrix, matrix.series[0]!, 1, 1, limits)).toBeNull()
  })
})

describe('对账表与流水', () => {
  // 第 1 天首板，第 2 天一字连板（买不进），第 3 天开板回落，第 4 天平。
  const bars: Bar[] = [
    [10, 10, 10, 10, 10],
    [10, 11, 10, 11, 10],
    [12.1, 12.1, 12.1, 12.1, 11],
    [12.5, 12.6, 12, 12.2, 12.1],
    [12.2, 12.3, 12.1, 12.2, 12.2],
  ]

  it('一字涨停的买入日记进「买不进」，不进样本；能买的那一则按持有 1 日算', () => {
    const matrix = matrixOf(bars)
    const rows = signalAuditRows(matrix, 4)
    const first = rows.find((item) => item.signal === 'firstBoard')!
    // 首板在第 1 天，买入日是第 2 天的一字板。
    expect(first).toMatchObject({ count: 0, samples: 0, unfilled: 1, winRate: null, avgReturn1: null, enough: false })
    const streak = rows.find((item) => item.signal === 'streak')!
    // 连板在第 2 天，第 3 天 12.5 买入、收 12.2，第 4 天平：12.2 ÷ 12.5 − 1 = −2.4%。
    expect(streak).toMatchObject({ samples: 1, unfilled: 0, winRate: 0, avgReturn1: -2.4, payoff: null })
    expect(streak.samples).toBeLessThan(MIN_SAMPLES)
    expect(rows.map((item) => item.signal)).toEqual(['firstBoard', 'streak', 'broken', 'limitDown', 'newHigh'])
  })

  it('今日触发数只数表头那一天', () => {
    const matrix = matrixOf(bars)
    expect(signalAuditRows(matrix, 1).find((item) => item.signal === 'firstBoard')!.count).toBe(1)
    expect(signalAuditRows(matrix, 2).find((item) => item.signal === 'firstBoard')!.count).toBe(0)
  })

  it('流水：昨天的信号在今天的结果，一字买不进的没有买入价与浮盈', () => {
    const matrix = matrixOf(bars)
    expect(signalLogRows(matrix, 2)).toEqual([
      expect.objectContaining({
        symbol: MAIN,
        signal: 'firstBoard',
        status: 'unfilled',
        entry: null,
        changePercent: null,
        signalDate: DAYS[1],
        endDate: DAYS[2],
      }),
    ])
    expect(signalLogRows(matrix, 3)).toEqual([
      expect.objectContaining({ signal: 'streak', status: 'filled', entry: 12.5, last: 12.2, changePercent: -2.4 }),
    ])
  })

  it('前一个交易日没存档：流水是 null，不拿更早的日子顶', () => {
    const matrix = buildMatrix(DAYS.slice(0, 3), [
      { date: DAYS[0]!, rows: [row(MAIN, bars[0]!)] },
      { date: DAYS[2]!, rows: [row(MAIN, bars[2]!)] },
    ])
    expect(signalLogRows(matrix, 2)).toBeNull()
    expect(signalLogRows(matrix, 0)).toBeNull()
  })

  it('逐日的账：一天一行、从早到晚；没触发的日子行照样在、比例与收益是 null；只留最近 days 天', () => {
    const matrix = matrixOf(bars)
    const rows = signalHistoryRows(matrix, 4, 'streak', 30)
    expect(rows.map((item) => item.date)).toEqual(DAYS.slice(0, 5))
    expect(rows[2]).toMatchObject({ count: 1, settled: 1, unfilled: 0, winRate: 0, avgReturn1: -2.4, avgReturn5: null })
    expect(rows[0]).toMatchObject({ count: 0, settled: 0, winRate: null, avgReturn1: null })
    expect(signalHistoryRows(matrix, 4, 'streak', 2).map((item) => item.date)).toEqual(DAYS.slice(3, 5))
    // 首板那天的那一批买不进：触发 1、已有结果 0、买不进 1，比例是 null 不是 0。
    expect(signalHistoryRows(matrix, 4, 'firstBoard', 30)[1]).toMatchObject({
      count: 1,
      settled: 0,
      unfilled: 1,
      winRate: null,
    })
  })

  it('逐日的账：没存档的日子没有行', () => {
    const matrix = buildMatrix(DAYS.slice(0, 3), [
      { date: DAYS[0]!, rows: [row(MAIN, bars[0]!)] },
      { date: DAYS[2]!, rows: [row(MAIN, bars[2]!)] },
    ])
    expect(signalHistoryRows(matrix, 2, 'streak', 30).map((item) => item.date)).toEqual([DAYS[0], DAYS[2]])
  })

  it('按分板：有样本的板各一行，没有的不出行', () => {
    const matrix = matrixOf(bars)
    expect(signalBoardRows(matrix, 4, 'streak')).toEqual([
      expect.objectContaining({ board: 'main', triggered: 1, samples: 1, enough: false, winRate: 0, avgReturn1: -2.4 }),
    ])
    expect(signalBoardRows(matrix, 4, 'limitDown')).toEqual([])
  })

  it('某一天触发的每一则：带之后的结果；信号在最后一天时买入日还没到', () => {
    const matrix = matrixOf(bars)
    expect(signalSampleRows(matrix, 4, 'streak', 2)).toEqual([
      expect.objectContaining({
        symbol: MAIN,
        status: 'filled',
        entry: 12.5,
        dayReturn: -2.4,
        return1: -2.4,
        return5: null,
        signalDate: DAYS[2],
        endDate: DAYS[4],
      }),
    ])
    expect(signalSampleRows(matrix, 4, 'firstBoard', 1)).toEqual([
      expect.objectContaining({ status: 'unfilled', entry: null, return1: null }),
    ])
    expect(signalSampleRows(matrix, 4, 'streak', 3)).toEqual([])
    // 只算到首板那天：买入日还没到。
    expect(signalSampleRows(matrix, 1, 'firstBoard', 1)).toEqual([
      expect.objectContaining({ status: 'pending', entry: null, return1: null }),
    ])
  })
})
