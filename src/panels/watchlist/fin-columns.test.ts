// SPDX-License-Identifier: AGPL-3.0-only
import { finReading, type FinReading } from '@katanaview/market/cn-fin-reading'
import type { FinancialReport } from '@katanaview/market/cn-financials'
import { describe, expect, it } from 'vite-plus/test'
import { finCellText, finIneligible, finRowState, finTip, finTipMissing, finValueText } from './fin-columns'
import { sortRows, watchRow, type WatchRow } from '../kit/watchlist-model'

// 自选财务列的字与悬停卡（#2851）：位数按列固定、空格写「—」或「亏损」、同比按写出来的正负上色、卡上写报告期与公告日。

const report = (periodEnd: string, announceDate: string, values: Record<string, number | null>): FinancialReport => ({
  symbol: '000100.XSHE',
  periodEnd,
  announceDate,
  reportType: periodEnd.endsWith('12-31') ? 'annual' : periodEnd.endsWith('03-31') ? 'q1' : 'h1',
  revised: false,
  values,
})
const base = { totalAssets: 1000, totalLiabilities: 400, equityParent: 580, totalShares: 100, operatingCost: 60 }
const reports = [
  report('2024-03-31', '2024-04-26', {
    ...base,
    revenue: 100,
    netIncome: 11,
    netIncomeParent: 10,
    eps: 0.1,
    bps: 5.8,
    roe: 1.7,
  }),
  report('2024-12-31', '2025-04-25', {
    ...base,
    revenue: 420,
    netIncome: 44,
    netIncomeParent: 40,
    eps: 0.4,
    bps: 5.8,
    roe: 6.9,
  }),
  report('2025-03-31', '2025-04-25', {
    ...base,
    revenue: 90,
    netIncome: 9,
    netIncomeParent: 8,
    eps: 0.08,
    bps: 5.9,
    roe: 1.4,
  }),
]

describe('格里写什么', () => {
  it('位数按列固定：EPS 三位、BPS 与 PE、PB 两位、比率两位加 %；负数用 −、同比带 +', () => {
    expect(finValueText('eps', 0.08)).toBe('0.080')
    expect(finValueText('eps', -0.5)).toBe('−0.500')
    expect(finValueText('bps', 5.9)).toBe('5.90')
    expect(finValueText('peTtm', 1234.5)).toBe('1,234.50')
    expect(finValueText('roe', 0.014)).toBe('1.40%')
    expect(finValueText('revenueYoy', 0.1)).toBe('+10.00%')
    expect(finValueText('revenueYoy', -0.1)).toBe('−10.00%')
    expect(finValueText('revenueYoy', 0.00001)).toBe('0.00%')
  })

  it('亏损的 PE 写「亏损」（淡一档），别的空格写「—」；只有同比上色，0.00% 不上色', () => {
    const reading = finReading(reports, 10, '2025-04-26')
    expect(finCellText('revenueYoy', reading.cells.revenueYoy)).toEqual({ text: '−10.00%', tone: 'down' })
    expect(finCellText('debtRatio', reading.cells.debtRatio)).toEqual({ text: '40.00%' })
    expect(finCellText('peTtm', { value: null, reason: 'loss', sources: [] })).toEqual({ text: '亏损', muted: true })
    expect(finCellText('pb', { value: null, reason: 'noPrice', sources: [] })).toEqual({ text: '—' })
    expect(finCellText('revenueYoy', { value: 0.00001, sources: [] })).toEqual({ text: '0.00%' })
  })
})

describe('谁有财务列', () => {
  it('只有 A 股股票有；ETF、可转债、指数、别的市场、目录里没有的都写原因', () => {
    expect(finIneligible('XSHE', { board: 'main', kind: 'stock' })).toBeNull()
    expect(finIneligible('BJSE', { board: 'bse' })).toBeNull()
    expect(finIneligible('XSHG', { kind: 'fund' })).toContain('ETF')
    expect(finIneligible('XSHG', { kind: 'convertible' })).toContain('可转债')
    expect(finIneligible('XSHG', {})).toContain('指数')
    expect(finIneligible('XSHG', undefined)).toContain('品种目录')
    expect(finIneligible('BINANCE', { board: 'main' })).toContain('不是 A 股')
    expect(finIneligible(null, undefined)).toContain('不是 A 股')
  })
})

describe('悬停卡', () => {
  const reading: FinReading = finReading(reports, 10, '2025-04-26')
  it('写报告期、公告日、单位与口径；PE 写近四季怎么拼、合计多少、用的价', () => {
    const tip = finTip('peTtm', reading, 10)
    const rows = Object.fromEntries(tip.rows)
    expect(tip.name).toBe('市盈率 PE(TTM)')
    expect(rows['报告期']).toBe('2025 一季报（2025-03-31）')
    expect(rows['公告日']).toBe('2025-04-25（次一交易日起算进来）')
    expect(rows['还用到']).toBe('公告 2025-04-25 · 2024 年报\n公告 2024-04-26 · 2024 一季报')
    expect(rows['近四季归母净利']).toBe('0.00 亿元')
    expect(rows['每股']).toBe('0.380 元')
    expect(rows['价']).toBe('10.00（自选行现价，2025-04-26）')
    expect(rows['单位']).toBe('倍')
    expect(tip.notes.at(-1)).toContain('按 2025-04-26 对齐')
  })
  it('比应披露期旧的写出来；空的写为什么；没有读数的卡写原因', () => {
    const stale = finTip('eps', finReading(reports, 10, '2025-09-01'), 10)
    expect(stale.notes.join('\n')).toContain('报告期比最新应披露的 2025 中报 旧')
    const young = finTip('peTtm', finReading(reports.slice(2), 10, '2025-04-26'), 10)
    expect(young.value).toBe('—')
    expect(young.notes[0]).toBe('拼不齐近四个季度：缺 2024 年报、2024 一季报（上市不足四个季度，或那一期没公告）')
    expect(finTipMissing('pb', 'ETF 与基金没有上市公司财报').notes).toEqual(['ETF 与基金没有上市公司财报'])
  })
})

describe('按财务列排序', () => {
  const row = (code: string, reading: FinReading | undefined): WatchRow => ({
    ...watchRow(`${code}.XSHE`, undefined, { last: 10, changePercent: 0, quoteVolume: 1 }),
    ...(reading ? { fin: reading } : {}),
  })
  it('空的（亏损的 PE、没有读数的）正着反着都排最后', () => {
    const loss = finReading(
      [report('2024-12-31', '2025-04-25', { ...base, revenue: 1, netIncome: -5, netIncomeParent: -5, bps: 1 })],
      10,
      '2025-05-06',
    )
    const rows = [
      row('000001', undefined),
      row('000002', loss),
      row('000003', finReading(reports, 10, '2025-04-26')),
      row('000004', finReading(reports, 20, '2025-04-26')),
    ]
    expect(sortRows(rows, { column: 'peTtm', descending: true }).map((item) => item.code)).toEqual([
      '000004',
      '000003',
      '000001',
      '000002',
    ])
    expect(sortRows(rows, { column: 'peTtm', descending: false }).map((item) => item.code)).toEqual([
      '000003',
      '000004',
      '000001',
      '000002',
    ])
  })
})

describe('一行的财务状态：先判资格再看取数', () => {
  const off = { status: 'off' as const, date: '2025-04-26', tables: new Map() }
  const crypto = finIneligible('BINANCE', undefined)
  it('列表里一只 A 股都没有（取数是 off）时，非 A 股照样写自己的原因（#2854 Codex 评审）', () => {
    expect(finRowState(true, crypto, off, 'BTCUSDT.BINANCE', 1)).toEqual({ finWhy: crypto })
    expect(finRowState(true, '目录没到', off, '600000.XSHG', 1)).toEqual({ finWhy: '目录没到' })
  })
  it('同一只非 A 股的说明不随列表里有没有 A 股而变', () => {
    const ready = { status: 'ready' as const, date: '2025-04-26', tables: new Map([['000100.XSHE', { reports }]]) }
    expect(finRowState(true, crypto, ready, 'BTCUSDT.BINANCE', 1)).toEqual(
      finRowState(true, crypto, off, 'BTCUSDT.BINANCE', 1),
    )
  })
  it('列没显示什么都不写；A 股股票按表算，表还没回来写「正在取」，取不到写服务的原因', () => {
    const ready = {
      status: 'ready' as const,
      date: '2025-04-26',
      tables: new Map([
        ['000100.XSHE', { reports }],
        ['000200.XSHE', { reason: '上游失败' }],
      ]),
    }
    expect(finRowState(false, crypto, ready, 'BTCUSDT.BINANCE', 1)).toEqual({})
    expect(finRowState(true, null, ready, '000100.XSHE', 10).fin?.latest?.periodEnd).toBe('2025-03-31')
    expect(finRowState(true, null, ready, '000200.XSHE', 10)).toEqual({ finWhy: '上游失败' })
    expect(finRowState(true, null, ready, '000300.XSHE', 10)).toEqual({ finWhy: '正在取财务报表…' })
    expect(finRowState(true, null, { ...off, status: 'unavailable', reason: '没有连接' }, '000100.XSHE', 10)).toEqual({
      finWhy: '没有连接',
    })
  })
})
