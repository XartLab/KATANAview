// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Intent, Order, Trade } from '@katanaview/ledger'
import { attentionRank, buildOrderProgress } from './order-progress'

const order = (id: string, patch: Partial<Order> = {}) =>
  ({
    id,
    accountId: 'paper',
    instrument: '600000.XSHG',
    side: 'buy',
    qty: '100',
    filledQty: '0',
    avgPrice: null,
    state: 'working',
    createdAt: 1,
    deletedAt: null,
    ...patch,
  }) as Order

const fill = (item: Order, patch: Partial<Trade> = {}) =>
  ({
    id: 't-' + item.id,
    kind: 'fill',
    orderId: item.id,
    accountId: item.accountId,
    instrument: item.instrument,
    side: item.side,
    qty: item.filledQty,
    price: item.avgPrice,
    deletedAt: null,
    ...patch,
  }) as Trade

const parent = order('p', { qty: '500', intentId: 'i' })
const child = order('c', { parentId: 'p', filledQty: '100', avgPrice: '10', state: 'filled' })
const intent = {
  id: 'i',
  accountId: 'paper',
  instrument: parent.instrument,
  deletedAt: null,
  arrival: { bid: '9.99', ask: '10.01', last: null, time: 0, source: 'mid' },
} as Intent
const progress = (orders: Order[], trades: Trade[] = [], source = intent) =>
  buildOrderProgress(orders, trades, new Map([[source.id, source]]), new Map())

describe('委托表与追踪窗共用的母子单进度', () => {
  it('A 股只按同向实成量汇总，部分成交撤单不抹掉已成量，重挂也不改母单目标', () => {
    const canceled = order('cancel', {
      parentId: 'p',
      state: 'canceled',
      createdAt: 2,
      qty: '400',
      filledQty: '200',
      avgPrice: '10.03',
    })
    const waiting = order('w', { parentId: 'p', qty: '200', createdAt: 3 })
    const orders = [waiting, canceled, child, parent]
    const before = structuredClone(orders)
    const result = progress(orders, [
      fill(canceled, { qty: '100' }),
      fill(canceled, { id: 't2', qty: '100' }),
      fill(child),
    ])
    expect(result.get('p')).toMatchObject({
      scope: 'parent',
      reason: null,
      targetQty: '500',
      filledQty: '300',
      remainingQty: '200',
      progress: 0.6,
      avgPrice: '10.02',
      slippage: { basis: 'mid', slippage: { computable: true, bps: '20' } },
    })
    expect(result.get('p')!.children.map((row) => row.order.id)).toEqual(['c', 'cancel', 'w'])
    expect(result.get('p')!.children[0]).toBe(result.get('c'))
    expect(result.get('cancel')).toMatchObject({
      scope: 'child',
      progress: 0.5,
      remainingQty: '200',
      slippage: { slippage: { bps: '30' } },
    })
    expect(result.get('w')).toMatchObject({
      progress: 0,
      avgPrice: null,
      slippage: { slippage: { computable: false } },
    })
    expect(orders).toEqual(before)
  })

  it('Crypto 多层拆单十进制相加，最后一档成交后余量严格归零', () => {
    const market = { accountId: 'spot', instrument: 'BTC-USDT', side: 'sell' as const }
    const root = order('root', { ...market, qty: '0.30000001' })
    const sub = order('sub', { ...market, parentId: 'root', qty: '0.3' })
    const first = order('f', {
      ...market,
      parentId: 'sub',
      qty: '0.1',
      filledQty: '0.1',
      avgPrice: '70000',
      state: 'filled',
    })
    const next = order('n', {
      ...market,
      parentId: 'sub',
      qty: '0.2',
      filledQty: '0.2',
      avgPrice: '70003',
      state: 'filled',
    })
    const last = order('last', {
      ...market,
      parentId: 'root',
      qty: '0.00000001',
      filledQty: '0.00000001',
      avgPrice: '70002',
      state: 'filled',
    })
    const partial = progress([root, sub, first, next], [fill(first), fill(next)])
    expect(partial.get('root')).toMatchObject({
      filledQty: '0.3',
      remainingQty: '0.00000001',
      avgPrice: '70002',
      slippage: { slippage: { computable: false } },
    })
    expect(partial.get('root')!.progress).toBeLessThan(1)
    const complete = progress([root, sub, first, next, last], [fill(first), fill(next), fill(last)])
    expect(complete.get('root')).toMatchObject({
      filledQty: '0.30000001',
      remainingQty: '0',
      progress: 1,
      avgPrice: '70002',
    })
  })

  it('不按同一意图、时间或品种猜母单；父单缺失仍显示本单进度，保护腿单独显示', () => {
    const standalone = { ...child, parentId: null, intentId: 'i' }
    const orphan = { ...child, id: 'lost', parentId: 'missing' }
    const reverse = { ...child, id: 'reverse', side: 'sell' as const }
    const protection = { ...child, id: 'stop', exit: { leg: 'stopLoss' as const, protection: true } }
    const rows = progress([parent, standalone, orphan, reverse, protection], [fill(reverse), fill(protection)])
    expect(rows.get('p')).toMatchObject({ scope: 'single', children: [], filledQty: '0' })
    expect(rows.get('c')).toMatchObject({ scope: 'single', reason: null, progress: 1 })
    expect(rows.get('lost')).toMatchObject({ scope: 'single', reason: 'unlinked', progress: 1 })
    for (const id of ['reverse', 'stop'])
      expect(rows.get(id)).toMatchObject({ scope: 'single', slippage: { basis: null } })
  })

  it('母单自成交与同向拆单并存、父单回报数量不一致都不猜汇总口径', () => {
    expect(progress([parent, child], [fill(parent, { qty: '50' }), fill(child)]).get('p')).toMatchObject({
      scope: 'conflict',
      reason: 'mixed',
      remainingQty: null,
      progress: null,
    })
    expect(progress([{ ...parent, filledQty: '50' }, child], [fill(child)]).get('p')).toMatchObject({ reason: 'mixed' })
    expect(progress([{ ...parent, filledQty: '100' }, child], [fill(child)]).get('p')).toMatchObject({
      filledQty: '100',
      progress: 0.2,
    })
  })

  it('缺明细、部分明细、跨账户明细、期初持仓与已删成交都不能证明母单进度', () => {
    for (const trades of [
      [],
      [fill(child, { qty: '50' })],
      [fill(child, { accountId: 'other' })],
      [fill(child, { kind: 'opening' })],
      [fill(child, { deletedAt: 1 })],
    ]) {
      expect(progress([parent, child], trades).get('p')).toMatchObject({
        scope: 'conflict',
        reason: 'invalid',
        progress: null,
      })
    }
    expect(progress([parent, child]).get('c')).toMatchObject({ scope: 'child', filledQty: '100', progress: 1 })
    const deleted = progress([parent, { ...child, deletedAt: 1 }], [fill(child)])
    expect(deleted.has('c')).toBe(false)
    expect(deleted.get('p')!.scope).toBe('single')
  })

  it('跨账户、跨品种、重复编号、循环引用、超量与无效数量均无进度', () => {
    for (const orders of [
      [parent, { ...child, accountId: 'other' }],
      [
        { ...parent, accountId: '' },
        { ...child, accountId: '' },
      ],
      [parent, { ...child, instrument: 'BTC-USDT' }],
      [parent, child, child],
      [{ ...parent, parentId: 'c' }, child],
      [{ ...parent, parentId: 'p' }],
      [{ ...parent, qty: '0' }],
      [parent, { ...child, filledQty: 'bad' }],
    ]) {
      expect(progress(orders, [fill(child)]).get('p')).toMatchObject({
        scope: 'conflict',
        reason: 'invalid',
        progress: null,
      })
    }
    expect(progress([{ ...parent, qty: '50' }, child], [fill(child)]).get('p')).toMatchObject({
      reason: 'overfill',
      filledQty: '100',
      progress: null,
      remainingQty: null,
    })
  })

  it('无效到达价不能让委托表报错或显示滑点，末档小额成交也应保留进度', () => {
    const bad = { ...intent, arrival: { ...intent.arrival!, ask: 'N/A' } }
    const tiny = { ...parent, qty: '1', filledQty: '0.00000001', avgPrice: '10' }
    const row = progress([tiny], [], bad).get('p')!
    expect(row.slippage.slippage.computable).toBe(false)
    expect(row.progress).toBeGreaterThan(0)
    expect(row.remainingQty).toBe('0.99999999')
  })

  it('某笔均价缺失不拿零价摊低均价；外账户的到达价不可继承', () => {
    const extra = { ...child, id: 'extra', avgPrice: null }
    expect(progress([parent, child, extra], [fill(child), fill(extra)]).get('p')).toMatchObject({
      filledQty: '200',
      avgPrice: null,
      slippage: { slippage: { computable: false } },
    })
    const foreign = progress([parent, child], [fill(child)], { ...intent, accountId: 'other' })
    for (const id of ['p', 'c']) expect(foreign.get(id)!.slippage.basis).toBeNull()
  })
})

it('待核实和断行情先于已拒，历史成交不因账户后来掉线而被标异常', () => {
  const row = { state: 'working' as const, unverified: false, stalled: false, ended: false, stale: false }
  expect(attentionRank({ ...row, stalled: true })).toBe(0)
  expect(attentionRank({ ...row, unverified: true })).toBe(0)
  expect(attentionRank({ ...row, stale: true })).toBe(0)
  expect(attentionRank({ ...row, state: 'rejected', ended: true })).toBe(1)
  expect(attentionRank({ ...row, state: 'filled', stale: true, ended: true })).toBe(2)
  expect(attentionRank(row)).toBe(2)
})
