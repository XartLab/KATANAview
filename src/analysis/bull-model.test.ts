// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  backfillLeft,
  bullColumnsFor,
  bullFiltered,
  bullMeta,
  bullMonths,
  bullParams,
  bullRows,
  spanText,
} from './bull-model'

const row = (symbol: string, startDate: string, changePercent: number, extra: Record<string, unknown> = {}) => ({
  symbol,
  name: symbol,
  startDate,
  endDate: startDate,
  changePercent,
  path: '10,21,33.1',
  limitDays: '101',
  lastDate: '2026-10-22',
  archiveFrom: '2026-01-05',
  archiveDays: 200,
  archiveWanted: 260,
  ...extra,
})

describe('近一年牛股的界面模型（#2724）', () => {
  it('参数：认不出的回默认（20 日、全部月份、排除北交所）', () => {
    expect(bullParams({})).toEqual({ window: '20', month: 'all', bse: 'exclude' })
    expect(bullParams({ window: '60', month: '2026-03', bse: 'include' })).toEqual({
      window: '60',
      month: '2026-03',
      bse: 'include',
    })
    expect(bullParams({ window: '15', month: '2026-3' }).window).toBe('20')
  })

  it('行：路径拆成数、涨停串拆成逐日的真假，起点月份；没有代码或起点的行扔掉', () => {
    const [first, ...rest] = bullRows([row('600001.XSHG', '2026-03-13', 0.331), { symbol: 'x' }])
    expect(rest).toEqual([])
    expect(first).toMatchObject({ month: '2026-03', path: [10, 21, 33.1], limits: [true, false, true] })
  })

  it('月份条：存档第一个月到最后一个月，每月一项（0 只的月份也在），最强的是那个月涨幅最大的', () => {
    const rows = bullRows([row('A', '2026-01-20', 0.5), row('B', '2026-03-02', 1.2), row('C', '2026-03-30', 2.4)])
    const months = bullMonths(rows, bullMeta(rows))
    expect(months.map((item) => [item.month, item.count, item.best?.symbol ?? null])).toEqual([
      ['2026-01', 1, 'A'],
      ['2026-02', 0, null],
      ['2026-03', 2, 'C'],
      ['2026-04', 0, null],
      ['2026-05', 0, null],
      ['2026-06', 0, null],
      ['2026-07', 0, null],
      ['2026-08', 0, null],
      ['2026-09', 0, null],
      ['2026-10', 0, null],
    ])
    expect(bullFiltered(rows, '2026-03').map((item) => item.symbol)).toEqual(['B', 'C'])
    expect(bullFiltered(rows, 'all')).toHaveLength(3)
  })

  it('窄格按次序收列：见顶日、起止先收，最后才收路径；排名、名称、区间涨幅一直在', () => {
    expect(bullColumnsFor(null).dropped).toEqual([])
    expect(bullColumnsFor(2000).dropped).toEqual([])
    expect(bullColumnsFor(900).dropped).toEqual([])
    expect(bullColumnsFor(880).dropped).toEqual(['peakDate'])
    expect(bullColumnsFor(760).dropped).toEqual(['peakDate', 'span'])
    expect(bullColumnsFor(400).kept).toEqual(['rank', 'name', 'changePercent', 'path'])
    expect(bullColumnsFor(320)).toEqual({
      kept: ['rank', 'name', 'changePercent'],
      dropped: ['peakDate', 'span', 'limitUpDays', 'maxStreak', 'reason', 'drawdownPercent', 'path'],
    })
  })

  it('起止写短：同年终点只写月-日，跨年两头都写年；回补差几天（攒满是 null）', () => {
    expect(spanText('2026-03-13', '2026-04-10')).toBe('26-03-13 → 04-10')
    expect(spanText('2025-12-25', '2026-01-08')).toBe('25-12-25 → 26-01-08')
    expect(backfillLeft({ archiveDays: 30, archiveWanted: 260 })).toBe(230)
    expect(backfillLeft({ archiveDays: 260, archiveWanted: 260 })).toBeNull()
    expect(backfillLeft({ archiveDays: null, archiveWanted: 260 })).toBeNull()
  })
})
