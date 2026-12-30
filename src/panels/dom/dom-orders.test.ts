// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { clickOrder, clickStop, mineByIndex, type DomOrderMark } from '../ledger-tables/click-orders'

const mark = (patch: Partial<DomOrderMark> & Pick<DomOrderMark, 'id' | 'side' | 'ticks'>): DomOrderMark => ({
  stop: false,
  qty: 1,
  ...patch,
})

describe('点哪一格下什么单（ATAS 默认，票里写死）', () => {
  // 买一 100、卖一 102（价差内只有 101）
  const market = { bidTicks: 100, askTicks: 102 }

  it('卖单列：卖价及以上是卖限价；点到买价及以下（市价另一侧）是卖止损', () => {
    expect(clickOrder({ column: 'asks', ticks: 105, ...market })).toEqual({ side: 'sell', kind: 'limit' })
    expect(clickOrder({ column: 'asks', ticks: 102, ...market })).toEqual({ side: 'sell', kind: 'limit' })
    expect(clickOrder({ column: 'asks', ticks: 100, ...market })).toEqual({ side: 'sell', kind: 'stop' })
    expect(clickOrder({ column: 'asks', ticks: 95, ...market })).toEqual({ side: 'sell', kind: 'stop' })
  })

  it('买单列：买价及以下是买限价；点到卖价及以上（市价另一侧）是买止损', () => {
    expect(clickOrder({ column: 'bids', ticks: 95, ...market })).toEqual({ side: 'buy', kind: 'limit' })
    expect(clickOrder({ column: 'bids', ticks: 100, ...market })).toEqual({ side: 'buy', kind: 'limit' })
    expect(clickOrder({ column: 'bids', ticks: 102, ...market })).toEqual({ side: 'buy', kind: 'stop' })
    expect(clickOrder({ column: 'bids', ticks: 110, ...market })).toEqual({ side: 'buy', kind: 'stop' })
  })

  it('别的列（价格、主动买卖…）看点的价在市价哪一边：以上卖、以下买，都是限价', () => {
    expect(clickOrder({ column: 'price', ticks: 104, ...market })).toEqual({ side: 'sell', kind: 'limit' })
    expect(clickOrder({ column: 'buys', ticks: 98, ...market })).toEqual({ side: 'buy', kind: 'limit' })
    expect(clickOrder({ column: 'mine', ticks: 102, ...market })).toEqual({ side: 'sell', kind: 'limit' })
    expect(clickOrder({ column: 'mine', ticks: 100, ...market })).toEqual({ side: 'buy', kind: 'limit' })
  })

  it('价差内：离买价近算买、离卖价近算卖，正中间算买；都不会立刻成交，所以是限价', () => {
    const wide = { bidTicks: 100, askTicks: 104 }
    expect(clickOrder({ column: 'price', ticks: 101, ...wide })).toEqual({ side: 'buy', kind: 'limit' })
    expect(clickOrder({ column: 'price', ticks: 102, ...wide })).toEqual({ side: 'buy', kind: 'limit' })
    expect(clickOrder({ column: 'price', ticks: 103, ...wide })).toEqual({ side: 'sell', kind: 'limit' })
  })

  it('盘口还没有买价或卖价：不下单', () => {
    expect(clickOrder({ column: 'asks', ticks: 105, bidTicks: null, askTicks: 102 })).toBeNull()
    expect(clickOrder({ column: 'bids', ticks: 95, bidTicks: 100, askTicks: null })).toBeNull()
  })
})

describe('我的挂单按档位归行', () => {
  it('买单往下归、卖单往上归，同一行的数量相加、委托号都留着', () => {
    const cells = mineByIndex(
      [
        mark({ id: 'a', side: 'buy', ticks: 103, qty: 2 }),
        mark({ id: 'b', side: 'buy', ticks: 101, qty: 1 }),
        mark({ id: 'c', side: 'sell', ticks: 103, qty: 3, stop: true }),
      ],
      5,
    )
    // 档距 5：买 103 → 第 20 档（100），买 101 → 第 20 档，卖 103 → 第 21 档（105）
    expect(cells.get(20)).toEqual({ buy: 3, sell: 0, stop: false, ids: ['a', 'b'] })
    expect(cells.get(21)).toEqual({ buy: 0, sell: 3, stop: true, ids: ['c'] })
    expect(cells.size).toBe(2)
  })
})

it('指定下止损：中间的列取挂得上的那一侧，买单列、卖单列照列', () => {
  const at = (column: string, ticks: number) => clickStop({ column, ticks, bidTicks: 100, askTicks: 102 })
  expect(at('price', 90)).toEqual({ side: 'sell', kind: 'stop' })
  expect(at('sells', 110)).toEqual({ side: 'buy', kind: 'stop' })
  expect(at('bids', 90)?.side).toBe('buy')
  expect(at('asks', 110)?.side).toBe('sell')
  expect(clickStop({ column: 'price', ticks: 90, bidTicks: null, askTicks: 102 })).toBeNull()
})
