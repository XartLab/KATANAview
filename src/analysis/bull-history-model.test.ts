// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ALL, bullFilter, bullOptions, bullParams, bullRange, bullRows, NO_THEME } from './bull-history-model'
import type { TableRow } from './table-rows'

const row = (symbol: string, startDate: string, peakDate: string, theme: string | null, extra: TableRow = {}) => ({
  symbol,
  name: symbol,
  startDate,
  peakDate,
  changePercent: 0.5,
  limitUps: 2,
  maxStreak: 1,
  theme,
  ongoing: false,
  ...extra,
})

const ROWS = bullRows([
  row('600001.XSHG', '2026-01-05', '2026-02-10', '算力'),
  row('600002.XSHG', '2026-02-01', '2026-02-20', '算力', { ongoing: true }),
  row('300003.XSHE', '2025-11-01', '2025-12-01', '机器人'),
  row('600004.XSHG', '2026-03-02', '2026-03-20', null),
  row('600005.XSHG', 'bad', '2026-03-20', null),
])

describe('历史牛股的界面模型（#2729）', () => {
  it('参数：认不出的回到默认（N 20、不筛）', () => {
    expect(bullParams({})).toEqual({ days: '20', year: ALL, month: ALL, theme: ALL })
    expect(bullParams({ days: '60', year: '2026', month: '02', theme: '算力' })).toEqual({
      days: '60',
      year: '2026',
      month: '02',
      theme: '算力',
    })
    expect(bullParams({ days: '30', year: '26', month: '13' })).toMatchObject({ days: '20', year: ALL, month: ALL })
  })

  it('行：起点或见顶不是日期的丢掉；年月取见顶日；代码取六位', () => {
    expect(ROWS.map((item) => [item.code, item.year, item.month])).toEqual([
      ['600001', '2026', '02'],
      ['600002', '2026', '02'],
      ['300003', '2025', '12'],
      ['600004', '2026', '03'],
    ])
  })

  it('按见顶年份、月份、题材筛；「无题材」是题材为空的段；月份不选年份时是各年的同一个月', () => {
    const base = bullParams({})
    expect(bullFilter(ROWS, { ...base, year: '2026', month: '02' }).map((item) => item.symbol)).toEqual([
      '600001.XSHG',
      '600002.XSHG',
    ])
    expect(bullFilter(ROWS, { ...base, theme: NO_THEME }).map((item) => item.symbol)).toEqual(['600004.XSHG'])
    expect(bullFilter(ROWS, { ...base, month: '12' }).map((item) => item.symbol)).toEqual(['300003.XSHE'])
  })

  it('选项：年份新的在前，月份按所选年份，题材按所选年月（多的在前），无题材单数；选着却没有的值列为 0', () => {
    const options = bullOptions(ROWS, { ...bullParams({}), year: '2026', theme: '固态电池' })
    expect(options.years).toEqual([
      { value: '2026', count: 3 },
      { value: '2025', count: 1 },
    ])
    expect(options.months).toEqual([
      { value: '02', count: 2 },
      { value: '03', count: 1 },
    ])
    expect(options.themes).toEqual([
      { value: '算力', count: 2 },
      { value: '固态电池', count: 0 },
    ])
    expect(options.noTheme).toBe(1)
  })

  it('点一行摆到的一段：起点那天北京零点到见顶那天的最后一刻', () => {
    expect(bullRange({ startDate: '2026-01-05', peakDate: '2026-02-10' })).toEqual({
      from: Date.parse('2026-01-04T16:00:00Z'),
      to: Date.parse('2026-02-10T15:59:59.999Z'),
    })
  })
})
