// SPDX-License-Identifier: AGPL-3.0-only
import { setRuntimeVenues } from '@katanaview/market/catalog'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { parseWatchlistText, symbolText, watchlistText } from './watchlist-text'

describe('自选列表的 .txt（#703）', () => {
  afterEach(() => setRuntimeVenues([]))

  it('用户登记的场所（#2258）：导出写场所代码，导回来认得；没登记（清单没到）的列进不认识，不静默丢', () => {
    setRuntimeVenues(['MYEXCH'])
    expect(watchlistText(['BTCUSDT.MYEXCH', 'BTCUSDT.BINANCE'])).toBe('MYEXCH:BTCUSDT,BINANCE:BTCUSDT')
    expect(parseWatchlistText('MYEXCH:BTCUSDT,myexch:ETHUSDT,BINANCE:BTCUSDT')).toEqual({
      symbols: ['BTCUSDT.MYEXCH', 'ETHUSDT.MYEXCH', 'BTCUSDT.BINANCE'],
      unknown: [],
      sections: 0,
    })
    setRuntimeVenues([])
    expect(parseWatchlistText('MYEXCH:BTCUSDT')).toEqual({ symbols: [], unknown: ['MYEXCH:BTCUSDT'], sections: 0 })
  })

  it('导出：交易所大写加冒号，逗号分隔', () => {
    expect(watchlistText(['BTCUSDT.BINANCE', 'SIM1USDT-PERP.SIM', '600519.XSHG'])).toBe(
      'BINANCE:BTCUSDT,SIM:SIM1USDT.P,SSE:600519',
    )
    expect(symbolText('LOCAL')).toBe('LOCAL')
  })

  it('导出再导入往返一致', () => {
    const refs = ['BTCUSDT.BINANCE', 'ETH-USDT-SWAP.OKX', 'SIM1USDT-PERP.SIM', 'AAPL.XNAS', '00700.XHKG']
    expect(parseWatchlistText(watchlistText(refs))).toEqual({ symbols: refs, unknown: [], sections: 0 })
  })

  it('导入：逗号与换行都分隔，交易所不分大小写；分区标题跳过；重复的只留一个', () => {
    expect(parseWatchlistText('﻿###主力,binance:BTCUSDT\nBINANCE:BTCUSDT,\r\nOKX:ETH-USDT\n\n###备选')).toEqual({
      symbols: ['BTCUSDT.BINANCE', 'ETH-USDT.OKX'],
      unknown: [],
      sections: 2,
    })
  })

  it('不认识的一个个列出来：没有交易所前缀、交易所不认识、代码写法不对', () => {
    expect(parseWatchlistText('BTCUSDT,FOO:BAR,BINANCE:,BINANCE:BTC USDT,NASDAQ:AAPL')).toEqual({
      symbols: ['AAPL.XNAS'],
      unknown: ['BTCUSDT', 'FOO:BAR', 'BINANCE:', 'BINANCE:BTC USDT'],
      sections: 0,
    })
  })
  it('导入：带交易所后超过 32 字的算认不出，别的照常导入', () => {
    const long = `BINANCE:${'A'.repeat(26)}`
    const parsed = parseWatchlistText(`${long},BINANCE:BTCUSDT`)
    expect(parsed.unknown).toEqual([long])
    expect(parsed.symbols).toEqual(['BTCUSDT.BINANCE'])
  })
})
