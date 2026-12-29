// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import { axisMinutes, axisOf, intradayPoints, positionOf } from './intraday-axis'

const stock = (symbol: string, patch: Partial<Instrument> = {}): Instrument => ({
  ref: `${symbol}.XSHG`,
  code: symbol,
  symbol,
  venue: 'XSHG',
  category: 'stocks',
  product: 'spot',
  base: symbol,
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  board: 'main',
  ...patch,
})
const MAOTAI = stock('600519', { name: '贵州茅台' })
const BTC: Instrument = {
  ref: 'BTCUSDT.BINANCE',
  code: 'BTCUSDT',
  symbol: 'BTCUSDT',
  venue: 'BINANCE',
  category: 'crypto',
  product: 'spot',
  base: 'BTC',
  quote: 'USDT',
  precision: 2,
  tickSize: 0.01,
}
/** 北京时间的一刻。 */
const at = (clock: string, date = '2026-10-21') => Date.parse(`${date}T${clock}:00+08:00`)
const bar = (clock: string, close: number, date?: string): Bar => ({
  time: at(clock, date),
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
})

describe('横轴', () => {
  it('A 股是上午 9:30–11:30、下午 13:00–15:00（连续竞价加收盘集合竞价）共 240 分钟，午休不占宽', () => {
    const axis = axisOf(MAOTAI, at('10:00'))
    expect(axis.timeZone).toBe('Asia/Shanghai')
    expect(axis.spans).toEqual([
      [570, 690],
      [780, 900],
    ])
    expect(axisMinutes(axis)).toBe(240)
  })

  it('位置：开盘 0、上午最后一分钟与下午第一分钟相邻、收盘前一分钟 239/240；午休与盘前不在轴上', () => {
    const axis = axisOf(MAOTAI, at('10:00'))
    expect(positionOf(axis, at('09:30'))).toBe(0)
    expect(positionOf(axis, at('11:29'))).toBeCloseTo(119 / 240, 10)
    expect(positionOf(axis, at('13:00'))).toBeCloseTo(120 / 240, 10)
    expect(positionOf(axis, at('14:59'))).toBeCloseTo(239 / 240, 10)
    expect(positionOf(axis, at('12:00'))).toBeNull()
    expect(positionOf(axis, at('09:20'))).toBeNull()
  })

  it('交易所没有规则的品种（加密货币）整个 UTC 日', () => {
    const axis = axisOf(BTC, at('10:00'))
    expect(axis).toEqual({ timeZone: 'UTC', spans: [[0, 1440]] })
    expect(positionOf(axis, Date.parse('2026-10-21T12:00:00Z'))).toBe(0.5)
  })
})

describe('分时线的点', () => {
  it('只取最新一根所在那一天，午休、盘前的柱不画；x 在每分钟的中点', () => {
    const bars = [bar('14:59', 9, '2026-10-20'), bar('09:20', 1), bar('09:30', 10), bar('12:01', 5), bar('13:00', 11)]
    const result = intradayPoints(bars, MAOTAI)!
    expect(result.date).toBe('2026-10-21')
    expect(result.points.map((point) => point.close)).toEqual([10, 11])
    expect(result.points[0].x).toBeCloseTo(0.5 / 240, 10)
    expect(result.points[1].x).toBeCloseTo(120.5 / 240, 10)
  })

  it('盘后、周末看的是最近一个交易日：最新一根是哪天就是哪天', () => {
    const bars = [bar('14:59', 9, '2026-10-16'), bar('15:00', 9.5, '2026-10-16')]
    expect(intradayPoints(bars, MAOTAI)!.date).toBe('2026-10-16')
  })

  it('没有 K 线是 null', () => {
    expect(intradayPoints([], MAOTAI)).toBeNull()
  })
})
