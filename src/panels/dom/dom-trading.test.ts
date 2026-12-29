// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Order } from '@katanaview/ledger'
import { needsQtyConfirm, orderMarks, priceOfTicks, qtyPresets, ticksOfPrice } from '../ledger-tables/panel-trading'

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
})

// 沪深北实盘账户：默认数量从 1 股（本来会被拒）变成一手以后是能成交的单，人没定过数量不直接发。
describe('A 股实盘点价：数量没定过先确认', () => {
  const order = { symbol: '600519.XSHG', source: 'live', qty: '100', confirmed: null } as const

  it('实盘、预填的数量：要确认', () => {
    expect(needsQtyConfirm(order)).toBe(true)
  })

  it('人自己填过或确认过这个数量：直接发', () => {
    expect(needsQtyConfirm({ ...order, confirmed: { symbol: '600519.XSHG', qty: '100' } })).toBe(false)
  })

  it('在别的品种上填的、或数量后来变了：还要确认', () => {
    expect(needsQtyConfirm({ ...order, confirmed: { symbol: '000001.XSHE', qty: '100' } })).toBe(true)
    expect(needsQtyConfirm({ ...order, confirmed: { symbol: '600519.XSHG', qty: '200' } })).toBe(true)
  })

  it('模拟盘、交易所模拟账户、别的市场不拦', () => {
    expect(needsQtyConfirm({ ...order, source: 'paper' })).toBe(false)
    expect(needsQtyConfirm({ ...order, source: 'sim' })).toBe(false)
    expect(needsQtyConfirm({ ...order, symbol: 'BTCUSDT-PERP.OKX' })).toBe(false)
  })
})
