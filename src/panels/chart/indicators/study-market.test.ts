// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import { studyMarket } from './study-market'

// 指标要的品种规则从市场包的 rulesFor 来（rules-cn.ts 的出处在那边）：涨跌幅按板别、ST、新股；交易时段只取连续竞价与收盘集合竞价。

const stock = (patch: Partial<Instrument> & Pick<Instrument, 'symbol' | 'venue'>): Instrument => ({
  ref: `${patch.symbol}.${patch.venue}`,
  code: patch.symbol,
  category: 'stocks',
  product: 'spot',
  base: patch.symbol,
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  ...patch,
})
const NOW = Date.parse('2026-12-04T10:00:00+08:00')

describe('studyMarket', () => {
  it('涨跌幅跟着板别与 ST 走：主板 10、创业板 20、科创板 20、北交所 30、主板 ST（2026-07-06 起）10', () => {
    const limit = (patch: Partial<Instrument> & Pick<Instrument, 'symbol' | 'venue'>) =>
      studyMarket(stock(patch), NOW)?.priceLimitPercent
    expect(limit({ symbol: '600519', venue: 'XSHG', board: 'main' })).toBe(10)
    expect(limit({ symbol: '300750', venue: 'XSHE', board: 'chinext' })).toBe(20)
    expect(limit({ symbol: '688981', venue: 'XSHG', board: 'star' })).toBe(20)
    expect(limit({ symbol: '920001', venue: 'BJSE', board: 'bse' })).toBe(30)
    expect(limit({ symbol: '000001', venue: 'XSHE', board: 'main', flags: ['st'] })).toBe(10)
    expect(limit({ symbol: '603000', venue: 'XSHG', board: 'main', listedOn: '2026-12-03' })).toBeNull()
  })

  it('交易时段是 9:30–11:30、13:00–14:57、14:57–15:00（共 240 分钟），东八区', () => {
    expect(studyMarket(stock({ symbol: '600519', venue: 'XSHG', board: 'main' }), NOW)).toMatchObject({
      timeZone: 'Asia/Shanghai',
      tradingSessions: [
        { from: '09:30', to: '11:30' },
        { from: '13:00', to: '14:57' },
        { from: '14:57', to: '15:00' },
      ],
    })
  })

  it('给涨跌停标记的：最小价位与按日期生效的涨跌幅（创业板 2020-08-24 改制）', () => {
    const market = studyMarket(
      stock({ symbol: '300750', venue: 'XSHE', board: 'chinext', listedOn: '2018-06-11' }),
      NOW,
    )
    expect(market?.tickSize).toBe(0.01)
    expect(market?.priceLimits).toEqual([
      { from: null, percent: 10 },
      { from: '2020-08-24', percent: 20 },
    ])
  })

  it('没有品种、交易所没有规则（加密货币）是 null', () => {
    expect(studyMarket(null, NOW)).toBeNull()
    expect(studyMarket(stock({ symbol: 'BTCUSDT', venue: 'BINANCE' }), NOW)).toBeNull()
  })
})
