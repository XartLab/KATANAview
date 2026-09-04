import { describe, expect, it } from 'vitest'
import { ALL_QUOTES, fmtVolume, universeFilter } from './market-data'

describe('cross-asset market universes', () => {
  it('exposes real fixture identities for ETF, forex, commodity, futures, and crypto pages', () => {
    expect(universeFilter(ALL_QUOTES, 'etf').map((quote) => quote.symbol)).toEqual(['SPY', 'QQQ', 'GLD'])
    expect(universeFilter(ALL_QUOTES, 'forex').map((quote) => quote.symbol)).toEqual(['EURUSD', 'USDJPY'])
    expect(universeFilter(ALL_QUOTES, 'commodity').map((quote) => quote.symbol)).toEqual(['XAUUSD', 'WTI'])
    expect(universeFilter(ALL_QUOTES, 'us_futures').map((quote) => quote.symbol)).toEqual(['CL1!', 'ES1!'])
    expect(universeFilter(ALL_QUOTES, 'crypto')).toHaveLength(6)
  })

  it('keeps global pages bounded to non-local cross-asset markets', () => {
    const symbols = universeFilter(ALL_QUOTES, 'global').map((quote) => quote.symbol)
    expect(symbols).toContain('SPY')
    expect(symbols).toContain('EURUSD')
    expect(symbols).not.toContain('BTC-USDT')
    expect(symbols).not.toContain('600519.SS')
  })
})

describe('fmtVolume', () => {
  it('prints whole-share A股 volumes unchanged', () => {
    expect(fmtVolume(238)).toBe('238')
    expect(fmtVolume(0)).toBe('0')
  })

  it('rounds fractional crypto quantities instead of leaking float artifacts', () => {
    // 0.003 + 0.008 在 IEEE754 下是 0.010999999999999999，回归 tape 面板真机截图发现的显示 bug
    expect(fmtVolume(0.003 + 0.008)).toBe('0.011')
    expect(fmtVolume(0.8)).toBe('0.8')
    expect(fmtVolume(0.1 + 0.041)).toBe('0.141')
  })

  it('still applies 万/亿 units above their thresholds', () => {
    expect(fmtVolume(12_345)).toBe('1万')
    expect(fmtVolume(150_000_000)).toBe('1.50亿')
  })
})
