// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseCompareInput } from './compare-input'

// 多股对比手输代码的解析（#3005）。

describe('多股对比手输代码', () => {
  it('6 位代码按代码段认交易所，带交易所的几种写法都认，去重保持先后', () => {
    expect(parseCompareInput('600519 000001，300750;SH688981 600519.SH')).toEqual({
      symbols: ['600519.XSHG', '000001.XSHE', '300750.XSHE', '688981.XSHG'],
      bad: [],
    })
  })

  it('已经是品种 id 的原样收（加密货币、模拟品种）', () => {
    expect(parseCompareInput('BTCUSDT.BINANCE、605990.XSHG')).toEqual({
      symbols: ['BTCUSDT.BINANCE', '605990.XSHG'],
      bad: [],
    })
  })

  it('认不出的列进 bad，不静默丢；空输入两边都空', () => {
    expect(parseCompareInput('600519 12345 茅台')).toEqual({ symbols: ['600519.XSHG'], bad: ['12345', '茅台'] })
    expect(parseCompareInput('  ')).toEqual({ symbols: [], bad: [] })
  })
})
