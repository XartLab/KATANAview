// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { buildMatrix, type Matrix } from './day-bars-calc.ts'
import { wantedDays, type DayFile, type DayRow } from './day-bars.ts'
import type { SeriesStore } from './day-series.ts'
import { cnMarketStats, cnTrendReadings } from '@katanaview/market/cn-market-stats'
import { createMarketTrend, matrixStocks, matrixTrendStocks } from './market-trend.ts'

// 大盘指标与趋势强度（#2654）：手搭的全市场日线 → 读数。口径本身的金样例在市场包 cn-market-stats.test.ts，这里测日线怎么摆成「每只票一天」
// （除权换算、缺日）与取数的三条路径。

const trendAt = (matrix: Matrix, end: number) => cnTrendReadings(matrixTrendStocks(matrix, end))

/** 70 个真实交易日（到 2026-11-20），从早到晚。 */
const CALENDAR = wantedDays('2026-11-20', 70).reverse()
const LAST = CALENDAR.length - 1

type Path = { ref: string; closes: (number | null)[]; prevs?: (number | null)[]; volumes?: number[] }

/** 每只票一串收盘（null 是那天没行情）；昨收默认是前一天的收盘。 */
function matrixOf(paths: Path[], skip: ReadonlySet<string> = new Set()): Matrix {
  const files: DayFile[] = CALENDAR.filter((date) => !skip.has(date)).map((date) => {
    const at = CALENDAR.indexOf(date)
    const rows: DayRow[] = paths.flatMap((path): DayRow[] => {
      const close = path.closes[at]
      if (close === null || close === undefined) return []
      const prev = path.prevs?.[at] ?? path.closes[at - 1] ?? close
      const volume = path.volumes?.[at] ?? 1000
      return [[path.ref, path.ref, close, close, close, close, prev, volume, close * volume]]
    })
    return { date, rows }
  })
  return buildMatrix(CALENDAR, files)
}

const series = (length: number, at: (index: number) => number | null) => Array.from({ length }, (_, index) => at(index))

describe('日线摆成趋势强度要的每只票（matrixTrendStocks）', () => {
  it('站上 MA5 / MA20 / MA60：收盘 ≥ N 日均线；分母是当天有成交的全部只数（新股算分母不算分子）', () => {
    const up: Path = { ref: 'UP.XSHE', closes: series(70, (i) => 10 + i * 0.1) }
    const down: Path = { ref: 'DOWN.XSHE', closes: series(70, (i) => 20 - i * 0.1) }
    // 上市第 66 天：只有 5 天，MA5 判得了，MA20、MA60 判不了。
    const fresh: Path = { ref: 'NEW.XSHE', closes: series(70, (i) => (i >= 65 ? 5 + i * 0.01 : null)) }
    const trend = trendAt(matrixOf([up, down, fresh]), LAST)
    expect(trend.aboveMa5).toBeCloseTo((2 / 3) * 100, 1)
    expect(trend.aboveMa20).toBeCloseTo((1 / 3) * 100, 1)
    expect(trend.aboveMa60).toBeCloseTo((1 / 3) * 100, 1)
  })

  it('60 日新高 / 新低：收盘 ≥ / ≤ 近 60 天（含当天）收盘的最高 / 最低；高低比 = 新高 ÷（新高 + 新低）', () => {
    const up: Path = { ref: 'UP.XSHE', closes: series(70, (i) => 10 + i * 0.1) }
    const down: Path = { ref: 'DOWN.XSHE', closes: series(70, (i) => 20 - i * 0.1) }
    const down2: Path = { ref: 'DOWN2.XSHE', closes: series(70, (i) => 30 - i * 0.1) }
    // 60 天前曾经更高、现在在中间：都不算。
    const middle: Path = { ref: 'MID.XSHE', closes: series(70, (i) => 10 + Math.sin(i) * 3) }
    middle.closes[LAST] = 10
    const trend = trendAt(matrixOf([up, down, down2, middle]), LAST)
    expect(trend.newHigh60).toBe(1)
    expect(trend.newLow60).toBe(2)
    expect(trend.highLowRatio).toBeCloseTo(33.33, 2)
  })

  it('除权日按交易所昨收换成同一口径：10 送 10 后小涨是新高，不是新低', () => {
    // 前 65 天收 20，第 66 天除权（昨收 10），之后 10.05、10.1……
    const closes = series(70, (i) => (i < 65 ? 20 : 10 + (i - 64) * 0.05))
    const prevs = series(70, (i) => (i === 65 ? 10 : null))
    const trend = trendAt(matrixOf([{ ref: 'EX.XSHE', closes, prevs }]), LAST)
    expect(trend.newHigh60).toBe(1)
    expect(trend.newLow60).toBe(0)
    expect(trend.aboveMa60).toBe(100)
  })

  it('窗口里有一天全市场没存档：60 日的判不了（null，不写 0）、高低比也是 null；MA5 照判', () => {
    const up: Path = { ref: 'UP.XSHE', closes: series(70, (i) => 10 + i * 0.1) }
    const trend = trendAt(matrixOf([up], new Set([CALENDAR[LAST - 30]])), LAST)
    expect(trend.aboveMa5).toBe(100)
    expect(trend.aboveMa60).toBeNull()
    expect(trend.newHigh60).toBeNull()
    expect(trend.highLowRatio).toBeNull()
  })
})

describe('日线算的每只票一天（matrixStocks）', () => {
  it('量比 = 当日量 ÷ 前 5 天平均量（不含当天）；前 5 天缺一天就没有量比；涨跌幅 = 收 ÷ 昨收 − 1', () => {
    const volumes = series(70, (i) => (i === LAST ? 300 : 100)) as number[]
    const short = series(70, (i) => (i === LAST - 2 ? null : 10))
    const stocks = matrixStocks(
      matrixOf([
        { ref: 'A.XSHE', closes: series(70, (i) => (i === LAST ? 11 : 10)), volumes },
        { ref: 'B.XSHE', closes: short },
      ]),
      LAST,
    )
    expect(stocks[0]).toMatchObject({ turnover: null, volumeRatio: 3, traded: true })
    expect(stocks[0].change).toBeCloseTo(10, 9)
    expect(stocks[1].volumeRatio).toBeNull()
  })
})

describe('日线算的涨跌幅在阈值边界上（#2956 评审）', () => {
  it('昨收 10、收 10.5 / 9.5 正好 ±5%：不算涨跌 >5%；正好 +3% 与 +5% 都算强势', () => {
    const last = (close: number) => series(70, (i) => (i === LAST ? close : 10))
    const stocks = matrixStocks(
      matrixOf([
        { ref: 'A.XSHE', closes: last(10.5) },
        { ref: 'B.XSHE', closes: last(9.5) },
        { ref: 'C.XSHE', closes: last(10.3) },
      ]),
      LAST,
    )
    expect(stocks.map((stock) => stock.change)).toEqual([5, -5, 3])
    const stats = cnMarketStats(stocks)!
    expect([stats.up5, stats.down5, stats.strongUp, stats.strongDown]).toEqual([0, 0, 2, 1])
  })

  it('70 天都是 10.1：收盘等于三条均线算站上，等于窗口最高最低算新高也算新低', () => {
    const trend = trendAt(matrixOf([{ ref: 'F.XSHE', closes: series(70, () => 10.1) }]), LAST)
    expect([trend.aboveMa5, trend.aboveMa20, trend.aboveMa60, trend.newHigh60, trend.newLow60]).toEqual([
      100, 100, 100, 1, 1,
    ])
  })
})

const snapshotTable = (rows: Record<string, unknown>[], asOf: number): DatasetTable => ({
  dataset: 'cn.snapshot',
  asOf,
  availableAt: asOf,
  source: { provider: 'tencent', fallback: false },
  rows: rows as DatasetTable['rows'],
})

describe('大盘指标与趋势强度的取数（createMarketTrend）', () => {
  const NOW = Date.parse('2026-11-23T02:00:00Z') // 周一北京时间 10:00
  const archived = CALENDAR[LAST - 1]!
  const up: Path = { ref: 'UP.XSHE', closes: series(70, (i) => 10 + i * 0.1) }
  const matrix = matrixOf([up], new Set([CALENDAR[LAST - 10]]))
  const store = {
    get: async (date: string, key: string) =>
      date === archived && key === 'cn.snapshot'
        ? {
            fetchedAt: NOW,
            table: snapshotTable([{ changePercent: 6, volume: 10, turnoverRate: 8, volumeRatio: 2 }], NOW),
          }
        : null,
  } as unknown as SeriesStore
  const trend = createMarketTrend({
    snapshot: async () =>
      snapshotTable(
        [
          { changePercent: 3.5, volume: 10, turnoverRate: 6, volumeRatio: 1.6 },
          { changePercent: -1, volume: 10, turnoverRate: 1, volumeRatio: 0.8 },
          { changePercent: 0, volume: 0, turnoverRate: 0, volumeRatio: null },
        ],
        NOW,
      ),
    series: store,
    matrix: async () => matrix,
    now: () => NOW,
  })

  it('不写日期：读此刻的全市场快照（停牌不算）', async () => {
    const table = await trend.stats(undefined)
    expect(table.rows[0]).toMatchObject({
      date: '2026-11-23',
      basis: 'snapshot',
      total: 2,
      strongUp: 1,
      highTurnover: 1,
      highVolumeShare: 50,
      missing: null,
    })
  })

  it('往日存过快照：读快照存档；没存快照：由日线算，换手空着并写原因；两样都没有：报没有存档', async () => {
    expect((await trend.stats(archived)).rows[0]).toMatchObject({ basis: 'snapshot', up5: 1, avgTurnover: 8 })
    const fromBars = (await trend.stats(CALENDAR[LAST])).rows[0]!
    expect(fromBars).toMatchObject({ basis: 'dayBars', total: 1, avgTurnover: null, highTurnover: null })
    expect(String(fromBars.missing)).toContain('换手')
    await expect(trend.stats(CALENDAR[LAST - 10])).rejects.toThrow(/没有存档/)
  })

  it('走势：最近 days 个交易日一天一行；没存日线的那天各列空着写原因；存过快照的那天带高换手', async () => {
    const table = await trend.trend(12)
    expect(table.rows.map((row) => row.date)).toEqual(CALENDAR.slice(LAST - 11))
    const gap = table.rows.find((row) => row.date === CALENDAR[LAST - 10])!
    expect(gap.aboveMa5).toBeNull()
    expect(gap.missing).toBe('没有这一天的全市场日线存档')
    expect(table.rows.find((row) => row.date === archived)).toMatchObject({ highTurnover: 1, aboveMa5: 100 })
    expect(table.rows.at(-1)!.highTurnover).toBeNull()
  })

  it('写了日期、那天还没存档：照写的日子出行（各列空着写原因），不悄悄换成存档里最近的一天（#2656 审查）', async () => {
    // 存档到 2026-11-20（CALENDAR 的最后一天），此刻是 11-23 周一。
    const table = await trend.trend(2, '2026-11-23')
    expect(table.rows.map((row) => row.date)).toEqual(['2026-11-20', '2026-11-23'])
    expect(table.rows[1]).toMatchObject({ aboveMa5: null, missing: '没有这一天的全市场日线存档' })
    // 不写日期还是存档里最近的一天。
    expect((await trend.trend(1)).rows.map((row) => row.date)).toEqual(['2026-11-20'])
  })
})
