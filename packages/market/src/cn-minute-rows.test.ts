// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟信号两张表的行（#3043）：今天走到哪一分钟、区间里的交易日、比例写成百分数。
import { describe, expect, it } from 'vite-plus/test'
import { displayOf, liveMinute, minuteFeatureRows, tradingDatesIn } from './cn-minute-rows'

const at = (date: string, clock: string, seconds = 0) =>
  Date.parse(`${date}T${clock}:${String(seconds).padStart(2, '0')}Z`) - 8 * 3_600_000

describe('今天走到哪一分钟', () => {
  it('盘中是走完的最后一根；09:31 之前、15:00 那一根走完以后、休市日都不算盘中', () => {
    expect(liveMinute(at('2026-12-22', '09:30', 30))).toBeNull()
    expect(liveMinute(at('2026-12-22', '09:31'))).toEqual({ today: '2026-12-22', upTo: '09:31' })
    expect(liveMinute(at('2026-12-22', '09:32'))).toEqual({ today: '2026-12-22', upTo: '09:32' })
    expect(liveMinute(at('2026-12-22', '12:10'))).toEqual({ today: '2026-12-22', upTo: '11:30' })
    expect(liveMinute(at('2026-12-22', '14:59', 59))).toEqual({ today: '2026-12-22', upTo: '14:59' })
    expect(liveMinute(at('2026-12-22', '15:00'))).toBeNull()
    expect(liveMinute(at('2026-12-26', '10:00'))).toBeNull()
  })
})

describe('区间里的交易日', () => {
  it('跳过周末，不晚于今天', () => {
    expect(tradingDatesIn('2026-12-18', '2026-12-31', '2026-12-22')).toEqual(['2026-12-18', '2026-12-21', '2026-12-22'])
  })
})

describe('读数表', () => {
  it('比例写百分数，放量比与价不换；盘中只到走完的那一根', () => {
    expect(displayOf('pctVsPrevClose', 0.02)).toBe(2)
    expect(displayOf('volRatio1', 3)).toBe(3)
    expect(displayOf('vwap', null)).toBeNull()
    const bars = ['09:31', '09:32', '09:33'].map((clock) => ({
      clock,
      open: 10,
      high: 10,
      low: 10,
      close: 10,
      volume: 100,
      amount: 1000,
    }))
    const day = { symbol: '600000.XSHG', date: '2026-12-22', prevClose: 10, limitUp: 11, limitDown: 9, bars }
    const built = minuteFeatureRows('600000.XSHG', null, [day], at('2026-12-22', '09:32', 40))
    expect(built?.rows.map((row) => row.clock)).toEqual(['09:31', '09:32'])
    expect(built?.asOf).toBe(at('2026-12-22', '09:32'))
    expect(minuteFeatureRows('600000.XSHG', null, [day], at('2026-12-22', '16:00'), '2026-12-01')).toBeNull()
  })
})
