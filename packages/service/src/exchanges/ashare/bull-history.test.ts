// SPDX-License-Identifier: AGPL-3.0-only
// 历史牛股（#2990）的服务端：存档矩阵摆成每只票自己的交易日序列（停牌不占 N、缺日断开、新股窗口），排成 cn.bullHistory 与 cn.bullPath。
// 算法本身的金样例与性质在市场包 cn-bull-history.test.ts；这里只测摆序列、存档不足的原因、题材存档与表的列。数是合成的。
import { WireError } from '@katanaview/market/wire/protocol'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { bullCacheStats, bullSeriesOf, createBullHistory } from './bull-history.ts'
import { buildMatrix, type Matrix } from './day-bars-calc.ts'
import type { DayFile, DayRow } from './day-bars.ts'

const row = (ref: string, close: number, prev: number, name = ref): DayRow => [
  ref,
  name,
  prev,
  Math.max(close, prev),
  Math.min(close, prev),
  close,
  prev,
  1e6,
  1e8,
]

/** 20 个交易日（2026-03-02 起的工作日）。 */
const CALENDAR = Array.from({ length: 20 }, (_, k) => {
  const date = new Date(Date.UTC(2026, 2, 2) + Math.floor(k / 5) * 7 * 86_400_000 + (k % 5) * 86_400_000)
  return date.toISOString().slice(0, 10)
})

/** 按天给每只票的收盘（null 是那天停牌）；missing 里的日子整天没存档。昨收就是它上一个交易日的收盘。 */
function matrixOf(
  prices: Record<string, (number | null)[]>,
  missing: readonly number[] = [],
  names: Record<string, string> = {},
) {
  const files: DayFile[] = []
  const last: Record<string, number> = {}
  CALENDAR.forEach((date, k) => {
    const rows: DayRow[] = []
    for (const [ref, closes] of Object.entries(prices)) {
      const close = closes[k]
      if (close === null || close === undefined) continue
      rows.push(row(ref, close, last[ref] ?? close, names[ref] ?? ref))
      last[ref] = close
    }
    if (!missing.includes(k)) files.push({ date, rows })
  })
  return buildMatrix(CALENDAR, files)
}

const rising = (from: number, steps: number[]) => {
  const out: number[] = []
  let price = from
  for (const step of steps) out.push((price = Math.round(price * step * 100) / 100))
  return out
}

const noLimit = () => () => 5
const at = (matrix: Matrix, ref: string) => matrix.series.find((series) => series.ref === ref)!

describe('每只票自己的交易日序列', () => {
  it('停牌的日子不进序列、不断开；整天没存档的缺日之后另起一段', () => {
    const closes: (number | null)[] = rising(10, Array(20).fill(1.02))
    closes[4] = null
    closes[5] = null
    const matrix = matrixOf({ '600001.XSHG': closes }, [12])
    const item = bullSeriesOf(matrix, at(matrix, '600001.XSHG'), 19, noLimit())!
    expect(item.input.days).toHaveLength(17)
    expect(item.input.days.map((day) => day.date)).not.toContain(CALENDAR[4])
    expect(item.input.days.filter((day) => day.gap).map((day) => day.date)).toEqual([CALENDAR[13]])
    expect(item.input.guardUntil).toBe(0)
    expect(item.input.days[3]!.percent).toBe(10)
  })

  it('存档头一天之后才出现的是新股：头 5 天不设涨跌幅，也不能当启动日；北交所 1 天', () => {
    const late = [null, null, null, ...rising(20, Array(17).fill(1.01))]
    const matrix = matrixOf({ '600001.XSHG': rising(10, Array(20).fill(1)), '301001.XSHE': late, '920001.BJSE': late })
    const main = bullSeriesOf(matrix, at(matrix, '301001.XSHE'), 19, noLimit())!
    expect(main.input.guardUntil).toBe(5)
    expect(main.input.days.slice(0, 6).map((day) => day.percent)).toEqual([null, null, null, null, null, 20])
    const bse = bullSeriesOf(matrix, at(matrix, '920001.BJSE'), 19, () => 1)!
    expect(bse.input.guardUntil).toBe(1)
  })

  it('那天的简称判 ST（PIT）：戴帽以前是 10%，戴帽以后是 5%', () => {
    const files: DayFile[] = CALENDAR.map((date, k) => ({
      date,
      rows: [row('600002.XSHG', 10, 10, k < 10 ? '某某股份' : 'ST某某')],
    }))
    const matrix = buildMatrix(CALENDAR, files)
    const item = bullSeriesOf(matrix, at(matrix, '600002.XSHG'), 19, noLimit())!
    expect(item.input.days[9]!.percent).toBe(10)
    expect(item.input.days[10]!.percent).toBe(5)
  })
})

function service(matrix: Matrix, reasons: Record<string, DatasetRow[]> = {}) {
  return createBullHistory({
    matrixAt: async (date) => {
      const end = date ? matrix.calendar.indexOf(date) : matrix.calendar.length - 1
      return { matrix, end }
    },
    noLimitDays: noLimit,
    readReasons: async (date) => reasons[date] ?? null,
    now: () => Date.parse('2026-04-01T12:00:00Z'),
    provider: 'tdx',
  })
}

describe('cn.bullHistory', () => {
  it('按涨幅排、写区间与天数、涨停与连板、题材；没有存档的写 noArchive', async () => {
    // A：第 5 天起三连板；B：慢涨；C：一路跌，没有行。
    const a = rising(10, [1, 1, 1, 0.98, 0.97, 1.1, 1.1, 1.1, 1.02, 0.99, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])
    const matrix = matrixOf({
      '600001.XSHG': a,
      '000002.XSHE': rising(10, Array(20).fill(1.01)),
      '600003.XSHG': rising(10, Array(20).fill(0.99)),
    })
    const reasons = {
      [CALENDAR[5]!]: [{ symbol: '600001.XSHG', reasons: '机器人+减速器' }],
      [CALENDAR[6]!]: [{ symbol: '600001.XSHG', reasons: '机器人' }],
    }
    const table = await service(matrix, reasons).query('cn.bullHistory', { days: '10' })
    expect(table.rows.map((item) => item.symbol)).toEqual(['600001.XSHG', '000002.XSHE'])
    expect(table.rows[0]).toMatchObject({
      rank: 1,
      startDate: CALENDAR[4],
      topDate: CALENDAR[8],
      days: 4,
      limitUps: 3,
      maxStreak: 3,
      theme: '机器人',
      themeNote: null,
      themeDays: 2,
      afterDays: 5,
      startIndex: 4,
      topIndex: 8,
      window: 10,
      archiveFrom: CALENDAR[0],
      archiveTo: CALENDAR[19],
      archiveDays: 20,
      board: 'main',
      st: false,
    })
    expect(table.rows[0]!.gainPercent).toBeCloseTo((a[8]! / a[4]! - 1) * 100, 1)
    expect(table.rows[1]).toMatchObject({ theme: null, themeNote: 'noReason', themeDays: 2, days: 10 })
    expect(table.source.incomplete).toBeUndefined()
  })

  it('哪个 N 都不够（存档不到 11 天）：回 not_ready，原因里写覆盖几天、不足 N 日', async () => {
    const matrix = matrixOf({ '600001.XSHG': rising(10, Array(20).fill(1.01)) }, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    const query = service(matrix).query('cn.bullHistory', { days: '10' })
    await expect(query).rejects.toBeInstanceOf(WireError)
    await expect(query).rejects.toMatchObject({ reason: { code: 'not_ready', text: '存档覆盖 10 天，不足 10 日' } })
    await expect(service(matrix).query('cn.bullHistory', { days: '20' })).rejects.toMatchObject({
      reason: { text: '存档覆盖 10 天，不足 10 日' },
    })
  })

  it('要的 N 不够、小一档的够（#2993 Codex P2）：不抛错，给能算的最大一档，window 写实际的，incomplete 写原因', async () => {
    // 存档 15 天：20 日、60 日不够，10 日够。
    const matrix = matrixOf({ '600001.XSHG': rising(10, Array(20).fill(1.01)) }, [0, 1, 2, 3, 4])
    for (const days of ['20', '60']) {
      const table = await service(matrix).query('cn.bullHistory', { days })
      expect(table.rows.length).toBeGreaterThan(0)
      expect(table.rows.every((row) => row.window === 10 && Number(row.days) <= 10)).toBe(true)
      expect(table.source.incomplete).toContain(`存档覆盖 15 天，不足 ${days} 日，先给 10 日`)
    }
  })
  it('存档还在回补（头几天没存）写进 incomplete；中间缺日也写', async () => {
    const backfilling = matrixOf({ '600001.XSHG': rising(10, Array(20).fill(1.01)) }, [0, 1, 2])
    const table = await service(backfilling).query('cn.bullHistory', { days: '10' })
    expect(table.source.incomplete).toBe(
      `日线存档只覆盖 ${CALENDAR[3]} 至 ${CALENDAR[19]} 的 17 个交易日，还在回补最近 20 个交易日`,
    )
    expect(table.rows[0]!.themeNote).toBe('noArchive')
    const gap = matrixOf({ '600001.XSHG': rising(10, Array(20).fill(1.01)) }, [7])
    expect((await service(gap).query('cn.bullHistory', { days: '10' })).source.incomplete).toContain('中间缺 1 天')
  })

  it('date 只用到那天为止的存档（复盘往日）', async () => {
    const matrix = matrixOf({ '600001.XSHG': rising(10, [...Array(12).fill(1), ...Array(8).fill(1.05)]) })
    const table = await service(matrix).query('cn.bullHistory', { days: '10', date: CALENDAR[11] })
    expect(table.rows).toEqual([])
    expect(table.rows.every((item) => String(item.topDate) <= CALENDAR[11]!)).toBe(true)
    const later = await service(matrix).query('cn.bullHistory', { days: '10' })
    expect(later.rows[0]!.archiveTo).toBe(CALENDAR[19])
  })
})

describe('缓存（#2993 Codex P2）', () => {
  it('来回切复盘日期：序列只留一份（按存档最后一天摆），排行只留最近几张，不按日期越攒越多', async () => {
    const matrix = matrixOf({
      '600001.XSHG': rising(10, Array(20).fill(1.02)),
      '000002.XSHE': rising(10, Array(20).fill(1.01)),
    })
    const bull = service(matrix)
    for (const date of CALENDAR.slice(11)) await bull.query('cn.bullHistory', { days: '10', date })
    const stats = bullCacheStats(matrix)
    expect(stats.series).toBe(1)
    expect(stats.tables).toBeLessThanOrEqual(6)
    // 切回最早那天，结果跟第一次一样（截出来的序列没有串到之后的日子）。
    const back = await bull.query('cn.bullHistory', { days: '10', date: CALENDAR[11] })
    expect(back.rows.every((row) => String(row.topDate) <= CALENDAR[11]!)).toBe(true)
    expect(back.rows[0]!.archiveTo).toBe(CALENDAR[11])
  })
})

describe('cn.bullPath', () => {
  it('一只票每个交易日一行：前复权收盘每段以最后一天为准，缺日换段，涨停打标', async () => {
    const closes = rising(10, [1, 1.1, 1.1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.02])
    const matrix = matrixOf({ '600001.XSHG': closes }, [10])
    const table = await service(matrix).query('cn.bullPath', { symbol: '600001.XSHG' })
    expect(table.rows).toHaveLength(19)
    expect(table.rows.at(-1)).toMatchObject({ close: closes[19], rawClose: closes[19], segment: 1 })
    expect(table.rows[9]).toMatchObject({ close: closes[9], segment: 0 })
    expect(table.rows.filter((item) => item.limitUp).map((item) => item.date)).toEqual([CALENDAR[1], CALENDAR[2]])
    expect((await service(matrix).query('cn.bullPath', { symbol: '' })).rows).toEqual([])
    await expect(service(matrix).query('cn.bullPath', { symbol: '600999.XSHG' })).rejects.toMatchObject({
      code: 'not_found',
    })
  })
})
