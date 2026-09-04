import { describe, expect, it } from 'vitest'
import { ALL_QUOTES, universeFilter } from './market-data'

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
