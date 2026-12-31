// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import {
  pairFills,
  type BookLeaf,
  type InstrumentSpec,
  type PositionRow,
  type Trade,
  type Order,
} from '@katanaview/ledger'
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

  it('同账户两策略分批减仓，逐步核对剩余批次、数量、浮盈与开仓费用', () => {
    const instrument = '689990.XSHG'
    const spec = {
      kind: 'stock',
      base: '689990',
      quote: 'CNY',
      allowShort: false,
      tickSize: '0.01',
      contractSize: '1',
    } as InstrumentSpec
    const rows = [
      ['A', 'buy', '1000', '10'],
      ['A', 'buy', '1600', '10'],
      ['B', 'buy', '1000', '20'],
      ['A', 'sell', '200', '15'],
      ['A', 'sell', '200', '16'],
    ] as const
    const orders = rows.map(([comment], i) =>
      order({ id: 'o' + i, accountId: 'shared', instrument, by: 'strategy', comment }),
    )
    const trades = rows.map(([, side, qty, price], i) => ({
      id: 't' + i,
      kind: 'fill',
      accountId: 'shared',
      instrument,
      orderId: orders[i]!.id,
      deletedAt: null,
      side,
      qty,
      price,
      time: i,
      seq: i,
      fees: [{ kind: 'commission', amount: '5', currency: 'CNY' }],
    })) as Trade[]
    for (const [count, remaining, fee] of [
      [3, 2600, '10'],
      [4, 2400, '9'],
      [5, 2200, '8'],
    ] as const) {
      const filled = trades.slice(0, count)
      const { position } = pairFills(filled, spec, 'fifo', 'net')
      const input = { ...position, accountId: 'shared', instrument, leg: 'net' } as PositionRow
      const owner = lotOwners(filled, ownersByOrder(orders, new Map()))
      const split = strategyLots([input], new Map([[instrument, spec]]), owner)
      const base = {
        id: 'shared-asset',
        account: { id: 'shared' },
        instrument,
        leg: 'net',
        held: true,
        qty: position.qty,
        mark: '14',
        openPnl: String(remaining * 4 - 6000),
      } as BookLeaf
      const [a, b] = split(base).map((row) => row.leaf)
      expect(a).toMatchObject({
        strategy: 'A',
        qty: String(remaining),
        openPnl: String(remaining * 4),
        fees: [{ currency: 'CNY', amount: fee }],
      })
      expect(b).toMatchObject({ strategy: 'B', qty: '1000', openPnl: '-6000' })
      expect(Number(a!.qty) + Number(b!.qty)).toBe(Number(position.qty))
      expect(Number(a!.openPnl) + Number(b!.openPnl)).toBe(Number(base.openPnl))
    }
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
