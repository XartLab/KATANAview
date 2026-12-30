// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { type BookLeaf, type InstrumentSpec, type PositionRow, type Trade, type Order } from '@katanaview/ledger'
import { activateLocale } from '../../i18n/i18n'
import { filterByOwner, orderOwner, ownerKey, ownerOptions, ownerText, ownersByOrder, lotOwners } from './attribution'

import { strategyLots } from './strategy-lots'
beforeAll(() => activateLocale('zh-CN'))

const order = (patch: Partial<Order>): Order =>
  ({
    id: 'o1',
    accountId: 'a1',
    instrument: 'BTCUSDT-PERP.OKX',
    comment: '',
    by: null,
    intentId: null,
    ...patch,
  }) as Order

describe('谁下的单', () => {
  it('策略单取意图里的策略编号，引擎单没有意图就取备注里的实例号', () => {
    const intents = new Map([['i1', 'td_btc']])
    expect(orderOwner(order({ by: 'strategy', intentId: 'i1', comment: 'x' }), intents)).toEqual({
      kind: 'strategy',
      name: 'td_btc',
    })
    expect(orderOwner(order({ by: 'strategy', comment: 'Trend-td_btc' }), intents)).toEqual({
      kind: 'strategy',
      name: 'Trend-td_btc',
    })
  })

  it('没有 by 的旧单读成不可知，不算手动', () => {
    const owner = orderOwner(order({ by: undefined }), new Map())
    expect(owner.kind).toBe('unknown')
    expect(ownerText(owner)).toBe('—')
    expect(ownerText(orderOwner(order({ by: 'human' }), new Map()))).toBe('手动')
  })

  it('共享仓位按剩余批次拆分，未成交和已删除的订单不抢归属', () => {
    const orders = ['A', 'B', 'C'].map((id) => order({ id, by: 'strategy', comment: id }))
    const lookup = lotOwners(
      ['A', 'B', 'C'].map((id) => ({ id, kind: 'fill', orderId: id, deletedAt: id === 'C' ? 1 : null })) as Trade[],
      ownersByOrder(orders, new Map()),
    )
    expect(lookup('C').kind).toBe('unknown')
    const leaf = {
      id: 'one',
      account: { id: 'a' },
      leg: 'net',
      instrument: 'BTC',
      held: true,
      qty: '3',
      mark: '110',
      openPnl: '20',
    } as BookLeaf
    const position = {
      accountId: 'a',
      leg: 'net',
      instrument: 'BTC',
      lots: [
        { id: 'A', qty: '2', price: '95', direction: 'long' },
        { id: 'B', qty: '1', price: '120', direction: 'long' },
      ],
    } as PositionRow
    const split = () =>
      strategyLots(
        [position],
        new Map([['BTC', { kind: 'spot', contractSize: '1', quote: 'USD' } as InstrumentSpec]]),
        lookup,
      )(leaf).map((x) => [x.leaf.strategy, x.leaf.qty, x.leaf.openPnl])
    expect(split()).toEqual([
      ['A', '2', '30'],
      ['B', '1', '-10'],
    ])
    position.lots[0]!.qty = '1'
    expect(split()).toEqual([[null, '3', '20']])
    leaf.qty = '2'
    expect(split()).toEqual([
      ['A', '1', '15'],
      ['B', '1', '-10'],
    ])
  })

  it('筛选条：策略在前带行数；选了表里已经没有的策略就显示全部', () => {
    const rows = [
      { id: 1, owner: { kind: 'human' as const, name: null } },
      { id: 2, owner: { kind: 'strategy' as const, name: 'b' } },
      { id: 3, owner: { kind: 'strategy' as const, name: 'a' } },
      { id: 4, owner: { kind: 'strategy' as const, name: 'b' } },
    ]
    expect(ownerOptions(rows).map((option) => [option.key, option.count])).toEqual([
      ['strategy:a', 1],
      ['strategy:b', 2],
      ['human', 1],
    ])
    expect(filterByOwner(rows, ownerKey(rows[1].owner)).map((row) => row.id)).toEqual([2, 4])
    expect(filterByOwner(rows, 'strategy:gone')).toHaveLength(4)
    expect(filterByOwner(rows, '')).toHaveLength(4)
  })
})
