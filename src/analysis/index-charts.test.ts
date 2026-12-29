// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  averageBars,
  changeBars,
  dayCandles,
  minuteBars,
  minuteSeries,
  selectedIndex,
  stepDay,
  strengthOrder,
} from './index-charts'

// 指数页（#2661）的两张图的纯模型。
const day = (date: string, close: number, extra: Record<string, unknown> = {}) => ({
  date,
  open: close,
  high: close + 1,
  low: close - 1,
  close,
  volume: 10,
  ...extra,
})
/** 涨跌幅是浮点算的：比到第 8 位小数。 */
const round = (value: number | null) => (value === null ? null : Math.round(value * 1e8) / 1e8)
const at = (clock: string) => Date.parse(`2026-10-20T${clock}:00+08:00`)

describe('日 K', () => {
  it('按日子排；涨跌幅对前一根收盘，第一根用行里给的；开高低收缺一个的行不画，不拿 0 补', () => {
    const days = dayCandles([
      day('2026-10-21', 99),
      day('2026-10-20', 100, { changePercent: 0.01 }),
      { date: '2026-10-22', open: 1, high: 2, low: null, close: 1 },
      day('2026-10-23', 101),
    ])
    expect(days.map((item) => item.date)).toEqual(['2026-10-20', '2026-10-21', '2026-10-23'])
    expect(days.map((item) => round(item.change))).toEqual([0.01, -0.01, round(101 / 99 - 1)])
    expect(days[0]!.bar.time).toBe(Date.parse('2026-10-20T00:00:00Z'))
  })

  it('没选或选的不在表里是最后一根（最近一个交易日）；方向键逐日挪，到头挪不动', () => {
    const days = dayCandles([day('2026-10-20', 1), day('2026-10-21', 2), day('2026-10-22', 3)])
    expect(selectedIndex(days, null)).toBe(2)
    expect(selectedIndex(days, '2026-10-01')).toBe(2)
    expect(selectedIndex(days, '2026-10-21')).toBe(1)
    expect(selectedIndex([], null)).toBe(-1)
    expect(stepDay(days, 1, 'ArrowLeft')).toBe('2026-10-20')
    expect(stepDay(days, 1, 'ArrowRight')).toBe('2026-10-22')
    expect(stepDay(days, 2, 'ArrowRight')).toBeNull()
    expect(stepDay(days, 2, 'Home')).toBe('2026-10-20')
    expect(stepDay(days, 0, 'End')).toBe('2026-10-22')
    expect(stepDay(days, 0, 'Enter')).toBeNull()
  })
})

describe('分时', () => {
  const rows = [
    { symbol: 'B', name: 'ChiNext', time: at('09:31'), price: 99, prevClose: 100, avgPrice: 99.5, amount: 5 },
    { symbol: 'A', name: 'SSE Composite', time: at('09:31'), price: 102, prevClose: 100, avgPrice: 101, amount: 20 },
    { symbol: 'A', name: 'SSE Composite', time: at('09:30'), price: 101, prevClose: 100, avgPrice: null, amount: 10 },
    { symbol: 'B', name: 'ChiNext', time: at('09:30'), price: 100.5, prevClose: 100, avgPrice: 100.5, amount: 3 },
    { symbol: 'A', time: at('09:32'), price: null },
  ]

  it('按品种分开、按时刻排，价缺的点不画', () => {
    const series = minuteSeries(rows)
    expect(series.map((item) => item.symbol)).toEqual(['B', 'A'])
    expect(series[1]!.points.map((point) => point.price)).toEqual([101, 102])
  })

  it('柱的开是上一分钟的价（第一根开在昨收），量是这一分钟的成交额；均价缺的分钟不画', () => {
    const a = minuteSeries(rows)[1]!
    expect(minuteBars(a).map((bar) => [bar.open, bar.close, bar.volume])).toEqual([
      [100, 101, 10],
      [101, 102, 20],
    ])
    expect(averageBars(a).map((bar) => bar.close)).toEqual([101])
    expect(changeBars(a).map((bar) => round(bar.close))).toEqual([0.01, 0.02])
  })

  it('强弱：按那一分钟（没给是最后一分钟）的涨跌幅从强到弱', () => {
    const series = minuteSeries(rows)
    expect(strengthOrder(series, null).map((item) => item.symbol)).toEqual(['A', 'B'])
    expect(strengthOrder(series, at('09:30')).map((item) => [item.symbol, round(item.change)])).toEqual([
      ['A', 0.01],
      ['B', 0.005],
    ])
  })

  it('没有昨收的品种画不出涨跌幅：涨跌幅线是空的，强弱排最后', () => {
    const series = minuteSeries([
      { symbol: 'X', time: at('09:30'), price: 10 },
      { symbol: 'A', time: at('09:30'), price: 99, prevClose: 100 },
    ])
    expect(changeBars(series[0]!)).toEqual([])
    expect(strengthOrder(series, null).map((item) => item.symbol)).toEqual(['A', 'X'])
  })
})
