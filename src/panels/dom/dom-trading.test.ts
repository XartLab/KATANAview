// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Order } from '@katanaview/ledger'
import { canAmend, orderMarks, priceOfTicks, qtyPresets, ticksOfPrice } from './dom-trading'

const order = (patch: Partial<Order>): Order =>
  ({
    id: 'o1',
    accountId: 'acc',
    instrument: 'okx:BTCUSDT.P',
    side: 'buy',
    type: 'limit',
    qty: '0.03',
    price: '59000',
    stopPrice: null,
    state: 'working',
    filledQty: '0',
    ...patch,
  }) as Order

describe('盘口点价的纯函数', () => {
  it('价位换价格串用十进制算，不出浮点尾巴', () => {
    expect(priceOfTicks(600001, 0.1)).toBe('60000.1')
    expect(priceOfTicks(3, 0.00001)).toBe('0.00003')
    expect(ticksOfPrice('60000.1', 0.1)).toBe(600001)
    expect(ticksOfPrice(null, 0.1)).toBeNull()
    expect(ticksOfPrice('0', 0.1)).toBeNull()
  })

  it('委托标记：只取这个账户这个品种的；止损单按触发价；数量是没成交的部分', () => {
    const marks = orderMarks(
      [
        order({}),
        order({ id: 'o2', accountId: 'other' }),
        order({ id: 'o3', instrument: 'okx:ETHUSDT.P' }),
        order({ id: 'o4', side: 'sell', type: 'stop', price: null, stopPrice: '61000', qty: '0.02' }),
        order({ id: 'o5', qty: '0.05', filledQty: '0.02', state: 'partial', price: '58000.5' }),
        order({ id: 'o6', price: null }),
      ],
      'acc',
      'okx:BTCUSDT.P',
      0.1,
    )
    expect(marks).toEqual([
      { id: 'o1', side: 'buy', stop: false, ticks: 590000, qty: 0.03 },
      { id: 'o4', side: 'sell', stop: true, ticks: 610000, qty: 0.02 },
      { id: 'o5', side: 'buy', stop: false, ticks: 580005, qty: 0.03 },
    ])
  })

  it('数量预设：最小量、×2、×5、×10；没有最小量用数量步长，都没有就没有预设', () => {
    expect(qtyPresets(0.01, 0.01).map((item) => `${item.label}=${item.qty}`)).toEqual([
      'min=0.01',
      '×2=0.02',
      '×5=0.05',
      '×10=0.1',
    ])
    expect(qtyPresets(undefined, 0.001)[0]).toEqual({ label: 'min', qty: '0.001' })
    expect(qtyPresets(undefined, undefined)).toEqual([])
  })

  it('QMT 账户不支持改单（撤了重下），OKX 支持', () => {
    expect(canAmend({ external: { provider: 'okx', ref: 'x' } })).toBe(true)
    expect(canAmend({ external: { provider: 'qmt', ref: 'x' } })).toBe(false)
    expect(canAmend({ external: null })).toBe(true)
  })
})
