// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { rawPrint } from '../../execution/test-port'
import { dec } from '../../ledger/num'
import type { Order } from '../../ledger/types'
import {
  dragOutLeg,
  orderLineId,
  orderLines,
  parseTradeLine,
  planFillMarkers,
  planTradeLines,
  positionLine,
  POSITION_LINE,
} from './trade-overlay'
import { ordersOf, PERP, place, t, tradeEnv as env, tradesOf } from './trade-test-env'

// 图上交易线的计划（#253）：台账与 Gateway 里真实的委托、持仓、成交 → 画哪几条线、哪几个箭头。手算的结果写在用例注释里。

describe('委托线', () => {
  it('挂着的限价单、止损单各一条线，止损限价两条（触发价、限价）；标签条写方向、类型与数量', async () => {
    const { ledger, gateway, fake, account } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    place(gateway, account, { side: 'buy', type: 'limit', qty: '2', price: '95' })
    place(gateway, account, { side: 'sell', type: 'stop', qty: '1', stopPrice: '90' })
    place(gateway, account, { side: 'buy', type: 'stop_limit', qty: '3', stopPrice: '105', price: '106' })
    const lines = orderLines(ordersOf(ledger), PERP)
    expect(lines.map((line) => [line.title, line.body, line.price])).toMatchObject([
      ['买 限价', '2', 95],
      ['卖 止损', '1', 90],
      ['买 止损限价触发', '3', 105],
      ['买 止损限价限价', '3', 106],
    ])
    expect(lines.map((line) => line.tone)).toEqual(['buy', 'sell', 'buy', 'buy'])
    expect(new Set(lines.map((line) => line.id)).size).toBe(4)
  })

  it('已成交、已撤的委托不画线；别的品种的委托不画', async () => {
    const { ledger, gateway, fake, account } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    const placed = place(gateway, account, { side: 'buy', type: 'limit', qty: '1', price: '95' })
    expect(orderLines(ordersOf(ledger), PERP)).toHaveLength(1)
    expect(orderLines(ordersOf(ledger), 'OTHER@t')).toEqual([])
    gateway.cancel(placed.ok ? placed.id! : '', 'ui')
    expect(orderLines(ordersOf(ledger), PERP)).toEqual([])
  })

  it('括号单与持仓上的保护单标「止盈」「止损」，protection 区分两者（改价、撤单走的路不同）', async () => {
    const { ledger, gateway, fake, account } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    place(gateway, account, { side: 'buy', type: 'limit', qty: '2', price: '95', takeProfit: '110', stopLoss: '90' })
    expect(orderLines(ordersOf(ledger), PERP).map((line) => [line.title, line.leg, line.protection])).toEqual([
      ['买 限价', null, false],
      ['止盈', 'takeProfit', false],
      ['止损', 'stopLoss', false],
    ])
    // 入场单穿过成交后，持仓上再设保护单
    fake.feed(PERP, [rawPrint(t(2), 94, 9)])
    gateway.cancelAll(account, PERP, 'ui')
    expect(gateway.setProtection(account, PERP, { takeProfit: '120' }, 'ui')).toMatchObject({ ok: true })
    const [exit] = orderLines(ordersOf(ledger), PERP)
    expect(exit).toMatchObject({ title: '止盈', leg: 'takeProfit', protection: true, price: 120, body: '2' })
  })

  it('部分成交的委托数量写「已成交/总量」', () => {
    const order = {
      id: 'o1',
      instrument: PERP,
      side: 'buy',
      type: 'limit',
      qty: '5',
      price: '95',
      stopPrice: null,
      state: 'partial',
      filledQty: '2',
      comment: '',
    } as Order
    expect(orderLines([order], PERP)[0].body).toBe('2/5')
  })
})

describe('持仓线', () => {
  it('画在开仓均价上，标签条写多 / 空、数量与浮动盈亏；没有最新价写「—」；平了没有线', () => {
    const long = positionLine({ qty: '3', avgPrice: '100', unrealized: dec('-4.5') })!
    expect(long).toMatchObject({
      id: POSITION_LINE,
      price: 100,
      title: '多',
      body: '3  −4.5',
      bodyTone: 'down',
      draggable: 'out',
    })
    const short = positionLine({ qty: '-2', avgPrice: '100', unrealized: dec('3') })!
    expect(short).toMatchObject({ title: '空', body: '2  +3', bodyTone: 'up' })
    expect(positionLine({ qty: '1', avgPrice: '100', unrealized: null })).toMatchObject({
      body: '1  —',
      bodyTone: null,
    })
    expect(positionLine({ qty: '0', avgPrice: null, unrealized: null })).toBeNull()
    expect(positionLine(null)).toBeNull()
  })

  it('真实成交出来的持仓：均价与浮动盈亏对上手算（100 买 3 手，最新价 104 → +12）', async () => {
    const { gateway, fake, account } = await env()
    place(gateway, account, { side: 'buy', type: 'market', qty: '3' })
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    fake.feed(PERP, [rawPrint(t(20), 104, 9)])
    const row = gateway.positions(account)[0]
    const line = positionLine({
      qty: row.qty,
      avgPrice: row.avgPrice,
      unrealized: row.unrealized ? dec(row.unrealized.amount) : null,
    })!
    expect(line).toMatchObject({ price: 100, title: '多', body: '3  +12', bodyTone: 'up' })
  })

  it('持仓线排在委托线前面（先画在下面）', async () => {
    const { ledger, gateway, fake, account } = await env()
    place(gateway, account, { side: 'buy', type: 'market', qty: '1' })
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    place(gateway, account, { side: 'sell', type: 'limit', qty: '1', price: '120' })
    const row = gateway.positions(account)[0]
    const lines = planTradeLines(ordersOf(ledger), { qty: row.qty, avgPrice: row.avgPrice, unrealized: null }, PERP)
    expect(lines.map((line) => line.title)).toEqual(['多', '卖 限价'])
  })
})

describe('从持仓线拖出止盈止损', () => {
  it('多头：高于均价是止盈、低于是止损；空头反过来；正好在均价上不算', () => {
    expect(dragOutLeg('3', 100, 110)).toBe('takeProfit')
    expect(dragOutLeg('3', 100, 90)).toBe('stopLoss')
    expect(dragOutLeg('-3', 100, 110)).toBe('stopLoss')
    expect(dragOutLeg('-3', 100, 90)).toBe('takeProfit')
    expect(dragOutLeg('3', 100, 100)).toBeNull()
  })
})

describe('命中的 id', () => {
  it('线的 id 与 ✕ 的 id 能解析回目标；不是交易线是 null', () => {
    expect(parseTradeLine(POSITION_LINE)).toEqual({ target: { kind: 'position' }, close: false })
    expect(parseTradeLine(`${POSITION_LINE}:close`)).toEqual({ target: { kind: 'position' }, close: true })
    expect(parseTradeLine(orderLineId('o-1', 'stopPrice'))).toEqual({
      target: { kind: 'order', orderId: 'o-1', field: 'stopPrice' },
      close: false,
    })
    expect(parseTradeLine(`${orderLineId('o-1', 'price')}:close`)).toEqual({
      target: { kind: 'order', orderId: 'o-1', field: 'price' },
      close: true,
    })
    expect(parseTradeLine('alert:a1')).toBeNull()
    expect(parseTradeLine(null)).toBeNull()
  })
})

describe('成交箭头', () => {
  it('这个品种的每一笔成交一个箭头，文字是数量 @ 成交价；方向照成交', async () => {
    const { ledger, gateway, fake, account } = await env()
    place(gateway, account, { side: 'buy', type: 'market', qty: '2' })
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    gateway.close(account, PERP, 'ui')
    fake.feed(PERP, [rawPrint(t(20), 103, 9)])
    const markers = planFillMarkers(tradesOf(ledger), PERP)
    expect(markers.map((marker) => [marker.side, marker.price, marker.text])).toEqual([
      ['buy', 100, '2 @ 100'],
      ['sell', 103, '2 @ 103'],
    ])
    expect(planFillMarkers(tradesOf(ledger), 'OTHER@t')).toEqual([])
  })

  it('一张委托吃了好几笔逐笔：并成一个箭头，数量相加，价是按量加权的均价（手算：100、101、102 各 1 → 3 @ 101）', async () => {
    const { ledger, gateway, fake, account } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    place(gateway, account, { side: 'buy', type: 'market', qty: '3' })
    fake.feed(PERP, [rawPrint(t(10), 100, 1), rawPrint(t(11), 101, 1), rawPrint(t(12), 102, 1)])
    expect(tradesOf(ledger).length).toBe(3)
    const markers = planFillMarkers(tradesOf(ledger), PERP)
    expect(markers).toHaveLength(1)
    expect(markers[0]).toMatchObject({ side: 'buy', price: 101, text: '3 @ 101', time: t(10) })
  })
})
