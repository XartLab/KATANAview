// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import { mainInstruments } from './main-instruments'

const instrument = (base: string, product: Instrument['product'], quote = 'USDT'): Instrument =>
  ({
    ref: `${base}${quote}${product === 'perp' ? '-PERP' : ''}.SIM`,
    code: `${base}${quote}`,
    symbol: `${base}${quote}`,
    venue: 'SIM',
    category: 'crypto',
    product,
    base,
    quote,
    precision: 2,
    tickSize: 0.01,
  }) as Instrument
const quote = (quoteVolume: number): Quote24h => ({ last: 1, changePercent: 0, quoteVolume })

describe('主要品种', () => {
  it('按 24 小时成交额从大到小，每个标的只取成交额最大的那个合约', () => {
    const list = [
      instrument('AAA', 'spot'),
      instrument('AAA', 'perp'),
      instrument('BBB', 'perp'),
      instrument('CCC', 'spot'),
    ]
    const quotes = new Map<string, Quote24h>([
      [list[0].ref, quote(10)],
      [list[1].ref, quote(500)],
      [list[2].ref, quote(300)],
      [list[3].ref, quote(900)],
    ])
    expect(mainInstruments(list, quotes, 3)).toEqual([list[3].ref, list[1].ref, list[2].ref])
    expect(mainInstruments(list, quotes, 2)).toEqual([list[3].ref, list[1].ref])
  })

  it('指数的合计成交额不挤走个股，剩余位置和纯指数来源仍能使用指数', () => {
    const stock = { ...instrument('605990', 'spot'), category: 'stocks', ref: '605990.XSHG' } as const
    const index = { ...instrument('000001', 'spot'), category: 'indices', ref: '000001.XSHG' } as const
    const quotes = new Map([
      [stock.ref, quote(8)],
      [index.ref, quote(5000)],
    ])
    expect(mainInstruments([index, stock], quotes, 1)).toEqual([stock.ref])
    expect(mainInstruments([index, stock], quotes, 2)).toEqual([stock.ref, index.ref])
    expect(mainInstruments([index], quotes, 1)).toEqual([index.ref])
  })
  it('目录空了就是空，不编品种', () => {
    expect(mainInstruments([], new Map())).toEqual([])
  })
})
