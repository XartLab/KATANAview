// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { heldSize } from './held-size'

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
