// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { manualTradingBlocked, manualTradingNote } from './manual-trading'

describe('A 股不收手动单：界面一侧', () => {
  it('沪、深、北的品种都算，别的场所与没有品种不算', () => {
    for (const ref of ['600519.XSHG', '000001.XSHE', '920000.BJSE']) expect(manualTradingBlocked(ref)).toBe(true)
    for (const ref of ['BTCUSDT.BINANCE', 'AAPL.XNAS', 'sim1', '', null, undefined])
      expect(manualTradingBlocked(ref)).toBe(false)
  })

  it('给界面的那一行字是「A 股暂不支持手动交易」，别的品种没有', () => {
    expect(manualTradingNote('600519.XSHG')).toBe('A 股暂不支持手动交易')
    expect(manualTradingNote('BTCUSDT.BINANCE')).toBeNull()
  })
})
