// SPDX-License-Identifier: AGPL-3.0-only
import { hasNativeEngine } from '@katanaview/data-engine'
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { createDailyDigest, isNewLow, newLowCount } from './daily-digest.ts'
import { blankMatrix, type Matrix, type Series } from './day-matrix.ts'

/** 一只票的日线：closes 从早到晚，昨收取前一天的收盘（没有除权）。 */
const series = (ref: string, closes: number[]): Series => ({
  ref,
  name: ref,
  names: [{ at: 0, name: ref }],
  open: Float64Array.from(closes),
  high: Float64Array.from(closes),
  low: Float64Array.from(closes),
  close: Float64Array.from(closes),
  volume: Float64Array.from(closes.map(() => 1e6)),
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
      ...blankMatrix(calendar),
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

describe.skipIf(!hasNativeEngine())('每日数据汇总（服务）', () => {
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
      storedThemes: async () => null,
      inUpstream: () => true,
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
  it('超出上游保留期的日子只读本地存档、不发请求；近期的照常问上游（#2685 评审）', async () => {
    const asked: string[] = []
    const dates = ['2026-08-03', '2026-08-04', '2026-12-02', '2026-12-03']
    const digest = createDailyDigest({
      history: async () => ({
        dataset: 'cn.sentimentHistory',
        asOf: 1,
        availableAt: 2,
        source: { provider: 'local-archive', fallback: false },
        rows: dates.map((date) => historyRow(date, 1e12)),
      }),
      newLow: async () => 1,
      indices: async () => null,
      emotion: async () => null,
      themes: async (date) => {
        asked.push(date)
        return [{ theme: `近期${date}`, count: 3 }]
      },
      storedThemes: async (date) => (date === '2026-08-04' ? [{ theme: '本机存的', count: 2 }] : null),
      inUpstream: (date) => date >= '2026-11-05',
    })
    const result = await digest.query(3, '2026-12-03')
    expect(asked).toEqual(['2026-12-02', '2026-12-03'])
    const [old, recent] = [result.rows[0]!, result.rows[2]!]
    expect(old.date).toBe('2026-08-04')
    expect(old.theme1).toBe('本机存的')
    expect(recent.theme1).toBe('近期2026-12-03')
    const none = (await digest.query(4, '2026-12-03')).rows[0]!
    expect(none.theme1).toBeNull()
    expect(none.missing).toContain('保留期')
  })
})
