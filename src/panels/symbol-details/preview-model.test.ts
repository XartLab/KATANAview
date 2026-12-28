// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import { axisOf } from '../kit/market/intraday-axis'
import { axisTicks, haltOf, intradayRange, intradaySeries, lastDaily, todayBar } from './preview-model'

const STOCK: Instrument = {
  ref: '600519.XSHG',
  code: '600519',
  symbol: '600519',
  venue: 'XSHG',
  category: 'stocks',
  product: 'spot',
  base: '600519',
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  board: 'main',
}
/** 北京时间的一刻。 */
const at = (clock: string, date = '2026-10-21') => Date.parse(`${date}T${clock}:00+08:00`)
const bar = (clock: string, close: number, volume = 100, date?: string): Bar => ({
  time: at(clock, date),
  open: close,
  high: close + 0.3,
  low: close - 0.3,
  close,
  volume,
})

describe('分时', () => {
  it('只取最新一天、横轴上的分钟：午休与盘前的柱不画，上午收盘与下午开盘相邻（不留空段）', () => {
    const series = intradaySeries(
      [bar('14:59', 9, 100, '2026-10-20'), bar('09:20', 1), bar('09:30', 10), bar('12:01', 5), bar('13:00', 11)],
      STOCK,
      at('13:00'),
    )!
    expect(series.date).toBe('2026-10-21')
    expect(series.minutes.map((minute) => minute.close)).toEqual([10, 11])
    expect(series.minutes[1].x - series.minutes[0].x).toBeCloseTo(120 / 240, 10)
    expect(series.step).toBeCloseTo(1 / 240, 10)
  })

  it('均价线是 VWAP：Σ(典型价 × 量) ÷ Σ量（同图表「分时」预设）；还没成交量是 null，不拿收盘价顶', () => {
    const series = intradaySeries(
      [bar('09:30', 10, 0), bar('09:31', 10, 100), bar('09:32', 13, 300)],
      STOCK,
      at('10:30'),
    )!
    expect(series.minutes[0].avg).toBeNull()
    expect(series.minutes[1].avg).toBeCloseTo(10, 10)
    expect(series.minutes[2].avg).toBeCloseTo((10 * 100 + 13 * 300) / 400, 10)
  })

  it('量柱按前一分钟涨跌着色（第一分钟比开盘）', () => {
    const series = intradaySeries([bar('09:30', 10), bar('09:31', 9.8), bar('09:32', 9.9)], STOCK, at('10:30'))!
    expect(series.minutes.map((minute) => minute.up)).toEqual([true, false, true])
  })

  it('没有 K 线是 null', () => {
    expect(intradaySeries([], STOCK, at('10:30'))).toBeNull()
  })

  it('纵轴围绕昨收对称，偏离最大的一边加 8% 留白；顶到涨跌停就不再往外', () => {
    const minutes = intradaySeries([bar('09:30', 10.5), bar('09:31', 9.8)], STOCK, at('10:30'))!.minutes
    const range = intradayRange(minutes, 10)!
    expect(range.base).toBe(10)
    expect(range.high - 10).toBeCloseTo(10 - range.low, 10)
    expect(range.high).toBeCloseTo(10 + 0.5 * 1.08, 10)
    expect(intradayRange(minutes, 10, { up: 10.3, down: 9.7 })).toEqual({ base: 10, low: 9.7, high: 10.3 })
  })

  it('没有昨收就没有基准：不拿第一分钟顶替，纵轴按这一天的价铺开', () => {
    const minutes = intradaySeries([bar('09:30', 10), bar('09:31', 11)], STOCK, at('10:30'))!.minutes.map((minute) => ({
      ...minute,
      avg: null,
    }))
    const range = intradayRange(minutes, undefined)!
    expect(range.base).toBeNull()
    expect(range.low).toBeCloseTo(10.5 - 0.5 * 1.08, 10)
    expect(range.high).toBeCloseTo(10.5 + 0.5 * 1.08, 10)
    expect(intradayRange([], undefined)).toBeNull()
  })

  it('最后一根分钟线不是今天的：没有今天的分时', () => {
    const last = [bar('14:59', 10, 1, '2026-10-20')]
    expect(intradaySeries(last, STOCK, at('09:20'))).toBeNull()
  })

  it('A 股的时间刻度：09:30、11:30/13:00、15:00', () => {
    expect(axisTicks(axisOf(STOCK, at('10:00')))).toEqual([
      { at: 0, text: '09:30' },
      { at: 0.5, text: '11:30/13:00' },
      { at: 1, text: '15:00' },
    ])
  })
})

describe('日 K', () => {
  it('取最近几根，高低不是数或高低倒挂的丢掉', () => {
    const bars = [
      bar('15:00', 10, 1, '2026-10-19'),
      { ...bar('15:00', 11, 1, '2026-10-20'), high: Number.NaN },
      { ...bar('15:00', 12, 1, '2026-10-21'), high: 1, low: 2 },
      bar('15:00', 13, 1, '2026-10-22'),
    ]
    expect(lastDaily(bars, 60).map((item) => item.close)).toEqual([10, 13])
    expect(lastDaily(bars, 1).map((item) => item.close)).toEqual([13])
  })
})

describe('今天的日 K', () => {
  it('最后一根是上一交易日（盘前、休市日）就没有今开最高最低', () => {
    const yesterday = bar('09:30', 10, 1, '2026-10-20')
    expect(todayBar(yesterday, at('09:20'), 'Asia/Shanghai')).toBeNull()
    const today = bar('09:30', 11)
    expect(todayBar(today, at('10:30'), 'Asia/Shanghai')).toBe(today)
    expect(todayBar(null, at('10:30'), 'Asia/Shanghai')).toBeNull()
  })
})

describe('停牌', () => {
  const now = at('10:30')
  const quote = { quoteVolume: 0, prevClose: 10, last: 10 }
  it('A 股股票开市以后成交额为 0：停牌（按无成交认）', () => {
    expect(haltOf(true, 'open', quote, null, now, 'Asia/Shanghai')).toEqual({ state: 'halted', basis: 'no-trade' })
  })

  it('今天的日 K 零量平价：停牌（数据源停牌日给昨收）', () => {
    const today = { time: at('09:30'), open: 10, high: 10, low: 10, close: 10, volume: 0 }
    expect(haltOf(true, 'break', { ...quote, quoteVolume: 1 }, today, now, 'Asia/Shanghai')).toEqual({
      state: 'halted',
      basis: 'flat-bar',
    })
    // 昨天的零量平价不算今天停牌。
    const yesterday = { ...today, time: at('09:30', '2026-10-20') }
    expect(haltOf(true, 'break', { ...quote, quoteVolume: 1 }, yesterday, now, 'Asia/Shanghai').state).toBe('none')
  })

  it('数据源直接说停牌就认：当天已有成交、日 K 还没回来、盘前都一样', () => {
    const told = { quoteVolume: 12060, prevClose: 12, last: 12.06, halted: true }
    for (const status of ['open', 'auction', null] as const)
      expect(haltOf(true, status, told, null, now, 'Asia/Shanghai')).toEqual({ state: 'halted', basis: 'source' })
    expect(haltOf(false, 'open', told, null, now, 'Asia/Shanghai').state).toBe('none')
  })

  it('盘前、集合竞价、休市、回放（没有状态）与非股票都不下结论', () => {
    for (const status of ['auction', 'closed', null] as const)
      expect(haltOf(true, status, quote, null, now, 'Asia/Shanghai').state).toBe('none')
    expect(haltOf(false, 'open', quote, null, now, 'Asia/Shanghai').state).toBe('none')
    expect(haltOf(true, 'open', { ...quote, quoteVolume: 5 }, null, now, 'Asia/Shanghai').state).toBe('none')
  })
})
