// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  coverageOf,
  filterBull,
  monthsOf,
  parseBullParams,
  parseBullRows,
  parsePath,
  pathWindow,
  peersOf,
  themeCounts,
  yearsOf,
} from './bull-history-model'

// 历史牛股件（#2990）的界面模型：行与参数的解析、按年 / 月 / 题材 / 板块标签筛、同期对照、小图取哪一段。

const row = (symbol: string, extra: Record<string, unknown> = {}) => ({
  rank: 1,
  symbol,
  name: symbol,
  board: 'main',
  st: false,
  gainPercent: 0.5,
  startDate: '2026-03-02',
  topDate: '2026-03-16',
  days: 10,
  limitUps: 2,
  maxStreak: 2,
  theme: 'AI',
  themeNote: null,
  themeDays: 3,
  drawdownPercent: -0.08,
  afterDays: 5,
  startIndex: 100,
  topIndex: 110,
  archiveFrom: '2025-12-01',
  archiveTo: '2026-12-21',
  archiveDays: 260,
  ...extra,
})

const rows = parseBullRows([
  row('600001.XSHG', { gainPercent: 1.2 }),
  row('300002.XSHE', { board: 'chinext', topDate: '2025-12-20', topIndex: 15, startIndex: 5, theme: '机器人' }),
  row('688003.XSHG', { board: 'star', st: true, gainPercent: 0.9, startIndex: 104, topIndex: 120 }),
  row('920004.BJSE', {
    board: 'bse',
    gainPercent: 0.7,
    startIndex: 106,
    topIndex: 130,
    theme: null,
    themeNote: 'noArchive',
  }),
  row('000005.XSHE', { gainPercent: 0.6, startIndex: 108, topIndex: 125 }),
  { symbol: '', gainPercent: 0.1 },
  row('000006.XSHE', { startDate: 'bad' }),
])

describe('历史牛股的界面模型', () => {
  it('缺必需列的行不要；百分比列按比例存（query 已换算）', () => {
    expect(rows.map((item) => item.symbol)).toEqual([
      '600001.XSHG',
      '300002.XSHE',
      '688003.XSHG',
      '920004.BJSE',
      '000005.XSHE',
    ])
    expect(rows[0]).toMatchObject({ gain: 1.2, drawdown: -0.08, board: 'main', themeNote: null })
    expect(rows[3]).toMatchObject({ theme: null, themeNote: 'noArchive' })
    expect(coverageOf(rows)).toEqual({ from: '2025-12-01', to: '2026-12-21', days: 260 })
  })

  it('参数：认不出的当没写，窗口默认 20', () => {
    expect(parseBullParams({ days: '7', year: '26', month: '13', exclude: 'st,foo,bse', pick: 'X' })).toEqual({
      days: '20',
      year: '',
      month: '',
      theme: '',
      exclude: ['st', 'bse'],
      pick: 'X',
    })
  })

  it('按见顶年、月、题材、标签筛；筛掉 ST 时带 ST 的科创也不要', () => {
    const base = { year: '', month: '', theme: '', exclude: [] }
    expect(filterBull(rows, { ...base, year: '2025' }).map((item) => item.symbol)).toEqual(['300002.XSHE'])
    expect(filterBull(rows, { ...base, year: '2026', month: '3' })).toHaveLength(4)
    expect(filterBull(rows, { ...base, theme: '机器人' }).map((item) => item.symbol)).toEqual(['300002.XSHE'])
    expect(filterBull(rows, { ...base, exclude: ['st', 'bse'] }).map((item) => item.symbol)).toEqual([
      '600001.XSHG',
      '300002.XSHE',
      '000005.XSHE',
    ])
    expect(yearsOf(rows)).toEqual(['2026', '2025'])
    expect(monthsOf(rows, '2025')).toEqual([12])
    expect(themeCounts(rows)).toEqual([
      { theme: 'AI', count: 3 },
      { theme: '机器人', count: 1 },
    ])
  })

  it('同期对照：重叠 ≥ 50% 的按涨幅排，不含自己与筛掉的标签，不受年月题材影响', () => {
    const selected = rows[0]!
    const peers = peersOf(rows, selected, [])
    // 选中的区间 100–110（11 天）：688003（104–120）重叠 7 天，920004（106–130）5 天不到一半，000005（108–125）3 天。
    expect(peers.map((item) => [item.symbol, Math.round(item.overlap * 100)])).toEqual([['688003.XSHG', 64]])
    expect(peersOf(rows, selected, ['st'])).toEqual([])
  })

  it('小图：启动前 8 天到见顶后 8 天；启动不在走势里是 null', () => {
    const points = parsePath(
      Array.from({ length: 40 }, (_, k) => ({
        date: `2026-02-${String(k + 1).padStart(2, '0')}`,
        close: 10 + k,
        limitUp: k === 20,
        segment: 0,
      })),
    )
    const view = pathWindow(points, { startDate: '2026-02-11', topDate: '2026-02-21' })!
    expect([view.points.length, view.start, view.top]).toEqual([27, 8, 18])
    expect(view.points.filter((point) => point.limitUp)).toHaveLength(1)
    expect(pathWindow(points, { startDate: '2026-01-01', topDate: '2026-02-21' })).toBeNull()
  })
})
