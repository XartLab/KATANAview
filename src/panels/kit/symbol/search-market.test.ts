// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { searchMarket } from './search-market'

describe('检索的市场语境', () => {
  it('当前品种是沪深北的，就是 A 股语境，不管工作区选了什么市场', () => {
    expect(searchMarket('600519.XSHG', 'all')).toBe('cn')
    expect(searchMarket('000001.XSHE', 'crypto')).toBe('cn')
    expect(searchMarket('920999.BJSE', 'all')).toBe('cn')
  })

  it('当前品种是别的市场的，就不是（哪怕工作区选了 A 股）', () => {
    expect(searchMarket('BTCUSDT.BINANCE', 'cn')).toBe('general')
    expect(searchMarket('SIM1USDT-PERP.SIM', 'cn')).toBe('general')
  })

  it('还没有品种时看工作区的市场', () => {
    expect(searchMarket(null, 'cn')).toBe('cn')
    expect(searchMarket(undefined, 'cn')).toBe('cn')
    expect(searchMarket(null, 'all')).toBe('general')
    expect(searchMarket(null, 'crypto')).toBe('general')
  })

  it('认不出场所的品种不当成 A 股', () => {
    expect(searchMarket('600519', 'cn')).toBe('general')
  })
})
