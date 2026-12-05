// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { createDailyDigest, isNewLow, newLowCount } from './daily-digest.ts'
import type { Matrix, Series } from './day-bars-calc.ts'

/** 一只票的日线：closes 从早到晚，昨收取前一天的收盘（没有除权）。 */
const series = (ref: string, closes: number[]): Series => ({
  ref,
  name: ref,
  open: Float64Array.from(closes),
  high: Float64Array.from(closes),
  close: Float64Array.from(closes),
  prev: Float64Array.from(closes.map((close, i) => (i === 0 ? close : closes[i - 1]!))),
  amount: Float64Array.from(closes.map(() => 1e8)),
})

const N = 100
const falling = Array.from({ length: N }, (_, i) => 100 - i * 0.5)
const rising = Array.from({ length: N }, (_, i) => 50 + i * 0.5)

describe('百日新低', () => {
  it('收盘不高于前 99 天调整后最低是新低；不够 100 天判不了（null）', () => {
    expect(isNewLow(series('a', falling), N - 1)).toBe(true)
    expect(isNewLow(series('b', rising), N - 1)).toBe(false)
    expect(isNewLow(series('c', falling.slice(0, 50)), 49)).toBeNull()
  })

  it('只数：判得了的票里数新低；一只都判不了是 null，不写 0', () => {
    const calendar = falling.map((_, i) => `d${i}`)
    const matrix: Matrix = {
      calendar,
      stored: calendar.map(() => true),
      series: [series('a', falling), series('b', rising)],
    }
    expect(newLowCount(matrix, N - 1)).toBe(1)
    expect(newLowCount(matrix, 10)).toBeNull()
  })
})

const historyRow = (date: string, amount: number): DatasetRow => ({
  date,
  limitUp: 30,
  broken: 10,
  limitDown: 2,
  sealRate: 75,
  maxStreak: 3,
  prevLimitUpChange: 1,
  rising: 3000,
  unchanged: 100,
  falling: 2000,
  amount,
  newHigh100: 40,
  missing: null,
})

describe('每日数据汇总（服务）', () => {
  it('多取一天算较前日；指数、温度、题材按日取，缺的写原因；终点之后的日子不出现', async () => {
    const asked: { days: number; end: string | undefined }[] = []
    const table = (rows: DatasetRow[]): DatasetTable => ({
      dataset: 'cn.sentimentHistory',
      asOf: 1,
      availableAt: 2,
      source: { provider: 'local-archive', fallback: false },
      rows,
    })
    const digest = createDailyDigest({
      history: async (days, end) => {
        asked.push({ days, end })
        return table([historyRow('2026-12-02', 1e12), historyRow('2026-12-03', 1.2e12)])
      },
      newLow: async () => 7,
      indices: async (date) =>
        date === '2026-12-03'
          ? [
              { symbol: '000001.XSHG', changePercent: 0.8 },
              { symbol: '399001.XSHE', changePercent: -0.2 },
              { symbol: '399006.XSHE', changePercent: 1.1 },
            ]
          : null,
      emotion: async (date) => (date === '2026-12-03' ? 61 : null),
      themes: async () => {
        throw new Error('上游没给')
      },
    })
    const result = await digest.query(1, '2026-12-03')
    expect(asked).toEqual([{ days: 2, end: '2026-12-03' }])
    expect(result.dataset).toBe('cn.dailyDigest')
    expect(result.rows).toHaveLength(1)
    const [row] = result.rows
    expect(row!.date).toBe('2026-12-03')
    expect(row!.amountChange).toBe(20)
    expect(row!.shChange).toBe(0.8)
    expect(row!.cybChange).toBe(1.1)
    expect(row!.emotionScore).toBe(61)
    expect(row!.newLow100).toBe(7)
    expect(row!.theme1).toBeNull()
    expect(row!.missing).toContain('涨停原因')

    const two = await digest.query(2, '2026-12-03')
    expect(two.rows[0]!.shChange).toBeNull()
    expect(two.rows[0]!.missing).toContain('指数存档')
  })
})
