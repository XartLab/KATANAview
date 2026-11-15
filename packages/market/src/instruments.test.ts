// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyFilter, formatSymbolRef } from './catalog'
import {
  contractSize,
  hasContractSize,
  searchInstruments,
  tradesRoundTheClock,
  type Instrument,
  type Quote24h,
} from './instruments'
import { parseSymbolQuery } from './query'

const inst = (code: string, base: string, quote: string, product: 'spot' | 'perp'): Instrument => ({
  ref: formatSymbolRef(code.replace('.P', ''), 'BINANCE', product),
  code,
  symbol: code.replace('.P', ''),
  venue: 'BINANCE',
  category: 'crypto',
  product,
  base,
  quote,
  precision: 2,
  tickSize: 0.01,
})

const INSTRUMENTS = [
  inst('BTCUSDT', 'BTC', 'USDT', 'spot'),
  inst('BTCUSDT.P', 'BTC', 'USDT', 'perp'),
  inst('BTCUSDC', 'BTC', 'USDC', 'spot'),
  inst('BTCEUR', 'BTC', 'EUR', 'spot'),
  inst('ETHUSDT', 'ETH', 'USDT', 'spot'),
  inst('ETHBTC', 'ETH', 'BTC', 'spot'),
  inst('BTTCUSDT', 'BTTC', 'USDT', 'spot'),
  inst('WBTCUSDT', 'WBTC', 'USDT', 'spot'),
]
const QUOTES = new Map<string, Quote24h>([
  ['BTCUSDT.BINANCE', { last: 62000, changePercent: 1, quoteVolume: 2e9 }],
  ['BTCUSDT-PERP.BINANCE', { last: 62010, changePercent: 1.1, quoteVolume: 9e9 }],
  ['BTCUSDC.BINANCE', { last: 62000, changePercent: 1, quoteVolume: 3e8 }],
  ['ETHUSDT.BINANCE', { last: 2700, changePercent: -2, quoteVolume: 3e9 }],
  ['BTTCUSDT.BINANCE', { last: 0.0000007, changePercent: 0, quoteVolume: 5e6 }],
  ['WBTCUSDT.BINANCE', { last: 62000, changePercent: 1, quoteVolume: 1e7 }],
])

const search = (text: string, filter = emptyFilter()) =>
  searchInstruments(INSTRUMENTS, QUOTES, parseSymbolQuery(text), filter)

describe('品种搜索（按资产分组，照 OpenMarket）', () => {
  it('不输入时按成交额排资产，资产内按成交额排合约', () => {
    const rows = search('')
    expect(rows.map((row) => row.base)).toEqual(['BTC', 'ETH', 'WBTC', 'BTTC'])
    expect(rows[0].instruments.map((item) => item.instrument.code)).toEqual([
      'BTCUSDT.P',
      'BTCUSDT',
      'BTCUSDC',
      'BTCEUR',
    ])
  })

  it('资产名完全相同排最前，其次开头相同，再次包含（含交易对里出现的）', () => {
    expect(search('btc').map((row) => row.base)).toEqual(['BTC', 'WBTC', 'ETH'])
    expect(search('bt').map((row) => row.base)).toEqual(['BTC', 'BTTC', 'WBTC', 'ETH'])
  })

  it('关键词筛：永续、计价货币', () => {
    expect(search('btc perp').flatMap((row) => row.instruments.map((item) => item.instrument.code))).toEqual([
      'BTCUSDT.P',
    ])
    expect(search('usdc').flatMap((row) => row.instruments.map((item) => item.instrument.code))).toEqual(['BTCUSDC'])
  })

  it('左栏筛选：别的交易所 / 别的分类就没有结果', () => {
    expect(search('btc', { ...emptyFilter(), venues: ['OKX'] })).toEqual([])
    expect(search('btc', { ...emptyFilter(), category: 'stocks' })).toEqual([])
    expect(search('btc cme')).toEqual([])
  })

  it('比值暂不支持，返回空', () => {
    expect(search('BTCUSDT/ETHUSDT')).toEqual([])
  })
})

describe('tradesRoundTheClock', () => {
  it('目录里能确定一直开的只有加密货币类（含模拟市场）；别的类不确定，是 false', () => {
    expect(tradesRoundTheClock({ category: 'crypto' })).toBe(true)
    expect(tradesRoundTheClock({ category: 'stocks' })).toBe(false)
    expect(tradesRoundTheClock({ category: 'futures' })).toBe(false)
    expect(tradesRoundTheClock({ category: 'forex' })).toBe(false)
  })
})

describe('按中文简称搜', () => {
  const MAOTAI: Instrument = {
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
    name: '贵州茅台',
  }
  const find = (text: string) =>
    searchInstruments([...INSTRUMENTS, MAOTAI], QUOTES, parseSymbolQuery(text), emptyFilter()).map((row) => row.base)

  it('简称的一部分、全名、代码都找得到', () => {
    expect(find('茅台')).toEqual(['600519'])
    expect(find('贵州茅台')).toEqual(['600519'])
    expect(find('600519')).toEqual(['600519'])
  })
})

describe('contractSize：每张合约折多少标的', () => {
  const perp = inst('BTCUSDT.P', 'BTC', 'USDT', 'perp')

  it('OKX 永续：unit_of_measure_qty 是 ctVal，contract_multiplier 是 1', () => {
    expect(contractSize({ ...perp, contractMultiplier: 1, unitOfMeasureQty: 0.01 })).toBe(0.01)
    expect(contractSize({ ...perp, contractMultiplier: 1, unitOfMeasureQty: 0.1 })).toBe(0.1)
  })

  it('两个字段相乘；只填一个时另一个按 1', () => {
    expect(contractSize({ contractMultiplier: 10, unitOfMeasureQty: 0.5 })).toBe(5)
    expect(contractSize({ contractMultiplier: 100 })).toBe(100)
    expect(contractSize({ unitOfMeasureQty: 0.01 })).toBe(0.01)
  })

  it('十进制安全：0.1 × 3 是 0.3，不是 0.30000000000000004', () => {
    expect(contractSize({ contractMultiplier: 3, unitOfMeasureQty: 0.1 })).toBe(0.3)
    expect(contractSize({ contractMultiplier: 7, unitOfMeasureQty: 0.01 })).toBe(0.07)
  })

  it('两个都没填缺省是 1（现货、股票、币安 U 本位：数量本来就是基础币）；hasContractSize 区分「没给」和「就是 1」', () => {
    expect(contractSize(perp)).toBe(1)
    expect(hasContractSize(perp)).toBe(false)
    expect(contractSize({ ...perp, unitOfMeasureQty: 1 })).toBe(1)
    expect(hasContractSize({ ...perp, unitOfMeasureQty: 1 })).toBe(true)
    expect(hasContractSize({ ...perp, contractMultiplier: 1 })).toBe(true)
  })
})
