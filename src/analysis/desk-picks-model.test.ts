// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { roomToLimit } from './desk-picks-model'

const TIME = Date.parse('2026-12-31T06:00:00Z')
const stock = { symbol: '600000.XSHG', name: '浦发银行', prevClose: 10, change: 0 }

describe('离涨停还差多少', () => {
  it('主板 10%、创业板 20%，按现在的价往上算', () => {
    expect(roomToLimit(stock, TIME)).toBeCloseTo(10)
    expect(roomToLimit({ ...stock, change: 4.5 }, TIME)).toBeCloseTo((11 / 10.45 - 1) * 100)
    expect(roomToLimit({ ...stock, symbol: '300768.XSHE' }, TIME)).toBeCloseTo(20)
  })
  it('到了涨停是 0，不写负数；缺昨收、缺涨跌、新股不写', () => {
    expect(roomToLimit({ ...stock, change: 10.01 }, TIME)).toBe(0)
    expect(roomToLimit({ ...stock, prevClose: null }, TIME)).toBeNull()
    expect(roomToLimit({ ...stock, change: null }, TIME)).toBeNull()
    expect(roomToLimit({ ...stock, name: 'N浦发' }, TIME)).toBeNull()
  })
})
