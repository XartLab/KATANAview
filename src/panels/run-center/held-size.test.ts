// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { symbolRef, type EngineDirectory } from '../kit/engine-symbol'
import { formatHeldSize, heldSize } from './held-size'

const spec = (instrumentId: string, multiplier: string) => ({
  instrumentId,
  multiplier,
  priceIncrement: '0.01',
  sizeIncrement: '0.01',
})
const instruments = [spec('ETH-USDT-SWAP.OKX', '0.1'), spec('BTC-USD-SWAP.OKX', '100'), spec('600519.XSHG', '1')]

describe('持仓数量按合约乘数折算', () => {
  it('读到乘数：币数带单位，张数在悬停里；多空（正负号）都一样', () => {
    expect(heldSize(instruments, 'ETH-USDT-SWAP.OKX', '0.69')).toEqual({ text: '0.069 ETH', hint: '0.69 张' })
    expect(heldSize(instruments, 'ETH-USDT-SWAP.OKX', '-3')).toEqual({ text: '-0.3 ETH', hint: '-3 张' })
  })

  it('读不到乘数：写明是张，不猜', () => {
    for (const list of [[], [spec('ETH-USDT-SWAP.OKX', '0')]]) {
      const shown = heldSize(list, 'ETH-USDT-SWAP.OKX', '0.69')
      expect(shown.text).toBe('0.69 张')
      expect(shown.hint).toBe('读不到合约乘数，没有折成币数')
    }
  })

  it('币本位合约乘出来是美元；现货本来就是币数；A 股是股', () => {
    expect(heldSize(instruments, 'BTC-USD-SWAP.OKX', '2')).toEqual({ text: '200 USD', hint: '2 张' })
    expect(heldSize([], 'BTC-USDT.OKX', '0.5')).toEqual({ text: '0.5 BTC' })
    expect(heldSize(instruments, '600519.XSHG', '100')).toEqual({ text: '100 股' })
  })
})

describe('持仓单位按完整品种目录匹配', () => {
  const perp = 'BTCUSDT-PERP.BINANCE'
  const spot = 'ETHUSDC.BYBIT'
  const equity = 'AAPL.XNAS'
  const directory: EngineDirectory = new Map([
    [perp, { ref: perp, category: 'crypto', product: 'perp', base: 'BTC', quote: 'USDT' }],
    [spot, { ref: spot, category: 'crypto', product: 'spot', base: 'ETH', quote: 'USDC' }],
    [equity, { ref: equity, category: 'stocks', product: 'spot', base: 'AAPL', quote: 'USD' }],
  ])

  it('规范的 OKX 永续代码保持原样，原生写法才转换', () => {
    const id = 'BTCUSDT-PERP.OKX'
    const catalog: EngineDirectory = new Map([
      [id, { ref: id, category: 'crypto', product: 'perp', base: 'BTC', quote: 'USDT' }],
    ])
    expect(symbolRef(id)).toBe(id)
    expect(symbolRef('BTC-USDT-SWAP.OKX')).toBe(id)
    expect(heldSize([spec(id, '0.01')], id, '2', catalog)).toEqual({ text: '0.02 BTC', hint: '2 张' })
  })

  it('永续按乘数折一次，网关直连和已折出的数量都不再乘', () => {
    expect(heldSize([spec(perp, '0.01')], perp, '-12', directory)).toEqual({ text: '-0.12 BTC', hint: '-12 张' })
    expect(formatHeldSize(perp, '12', '0.12', false, directory)).toEqual({ text: '0.12 BTC', hint: '12 张' })
    expect(heldSize('base', perp, '0.12', directory)).toEqual({ text: '0.12 BTC' })
  })

  it('目录现货按基础币，股票按股，A 股无法确定乘数时不猜手数', () => {
    expect(heldSize([spec(spot, '1')], spot, '2.5', directory)).toEqual({ text: '2.5 ETH' })
    expect(heldSize('base', spot, '2.5', directory)).toEqual({ text: '2.5 ETH' })
    expect(heldSize([spec(equity, '1')], equity, '15', directory)).toEqual({ text: '15 股' })
    expect(heldSize([spec('600519.XSHG', '100')], '600519.XSHG', '2', directory)).toEqual({ text: '200 股' })
    expect(heldSize([], '600519.XSHG', '2', directory)).toEqual({ text: '2 原量' })
    expect(heldSize('unknown', '600519.XSHG', '2', directory)).toEqual({ text: '2 原量（单位未知）' })
  })

  it('目录或乘数缺失、冲突，不能借用同代码另一场所的单位', () => {
    const other = 'BTCUSDT-PERP.BYBIT'
    expect(heldSize([spec(other, '0.1')], other, '3', directory)).toEqual({ text: '3 原量' })
    expect(heldSize([spec(perp, '0.1')], perp, '3')).toEqual({ text: '3 原量' })
    expect(heldSize([], spot, '3', directory)).toEqual({ text: '3 原量' })
    for (const entries of [[], [spec(perp, '0')], [spec(perp, '0.1'), spec(perp, '0.01')]]) {
      expect(heldSize(entries, perp, '3', directory).text).toBe('3 张')
    }
  })
})
