// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { Order } from '@katanaview/ledger'
import { activateLocale } from '../../i18n/i18n'
import {
  filterByOwner,
  orderOwner,
  ownerKey,
  ownerOptions,
  ownerText,
  ownersByOrder,
  positionStrategies,
} from './attribution'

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

  it('仓位归最近一张策略单的策略，人工单不改归属', () => {
    const orders = [
      order({ id: 'o3', by: 'human' }),
      order({ id: 'o2', by: 'strategy', comment: 'Tsmom-ts_eth' }),
      order({ id: 'o1', by: 'strategy', comment: 'Trend-td_btc' }),
      order({ id: 'o0', by: 'strategy', comment: 'Other', instrument: 'ETHUSDT-PERP.OKX' }),
    ]
    const of = positionStrategies(orders, ownersByOrder(orders, new Map()))
    expect(of('a1', 'BTCUSDT-PERP.OKX')).toBe('Tsmom-ts_eth')
    expect(of('a1', 'ETHUSDT-PERP.OKX')).toBe('Other')
    expect(of('a2', 'BTCUSDT-PERP.OKX')).toBeNull()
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
