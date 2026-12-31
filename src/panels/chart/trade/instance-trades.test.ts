// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import type { Trip } from '@katanaview/ledger'
import { FILL_MARKER_HIT } from '@katanaview/chart'
import { activateLocale } from '../../../i18n/i18n'
import type { PanelHost } from '../../kit/host'
import { instanceFocus, publishInstanceFocus, type InstanceFocus } from '../../kit/order/instance-focus'
import type { PanelContext } from '../../kit/types'
import { instanceTradePlan } from './instance-trades'
import { fillOrdersAt, traceFillMarker } from './trade-menu'
import { parseTradeLine, planTradeLinks } from './trade-overlay'

beforeAll(() => activateLocale('zh-CN'))

const symbol = '600519.XSHG'
const scope = { strategyId: 'alpha', instrumentId: symbol }
const shared = { ...scope, clientOrderId: 'C1', venueOrderId: 'V1', orderSide: 'BUY' }
const order = {
  ...shared,
  orderType: 'LIMIT',
  orderStatus: 'PARTIALLY_FILLED',
  quantity: '300',
  filledQty: '200',
  price: '1325',
  triggerPrice: null,
  avgPx: '1324.5',
  reduceOnly: false,
  planId: null,
  role: null,
  tsLast: 2,
  ledgerId: 'order-a',
}
const fill = {
  ...shared,
  tradeId: 'F1',
  lastQty: '100',
  lastPx: '1324',
  commission: null,
  commissionCurrency: null,
  tsEvent: 1,
}
const position = {
  ...scope,
  positionSide: 'LONG',
  quantity: '200',
  avgPxOpen: '1324.5',
  realizedPnl: null,
  unrealizedPnl: null,
  tsOpened: 1,
}
const selected = {
  id: scope.strategyId,
  account: 'demo',
  orders: [order],
  fills: [fill, { ...fill, tradeId: 'F2', tsEvent: 2, lastPx: '1325' }],
  positions: [position],
}
const focus: InstanceFocus = { selected, symbol }
const options = { qtyPlaces: 0, labels: true, showFills: true, showPosition: true }

describe('运行中心的实例焦点', () => {
  it('同一宿主、工作区、联动组内生效，失联仍占用图层，最后一个发布者卸载才恢复普通图表', () => {
    const host = {} as PanelHost
    const ctx = { workspaceId: 'w', instance: { group: 'A' } } as const
    const off = publishInstanceFocus(host, ctx, focus)
    expect(instanceFocus(host, ctx)).toBe(focus)
    expect(instanceFocus({} as PanelHost, ctx)).toBeUndefined()
    expect(instanceFocus(host, { ...ctx, workspaceId: 'other' })).toBeUndefined()
    expect(instanceFocus(host, { ...ctx, instance: { group: 'B' } })).toBeUndefined()
    expect(instanceFocus(host, { ...ctx, instance: { group: null } })).toBeUndefined()
    const stale = publishInstanceFocus(host, ctx, null)
    const other = publishInstanceFocus(host, ctx, null)
    expect(instanceFocus(host, ctx)).toBeNull()
    off?.()
    stale?.()
    expect(instanceFocus(host, ctx)).toBeNull()
    other?.()
    expect(instanceFocus(host, ctx)).toBeUndefined()
  })
  it('只画选中实例和品种的只读挂单、仓位和每一笔成交，不将部分成交合并或补齐未知时间', () => {
    const rows = {
      ...selected,
      orders: [
        order,
        { ...order, strategyId: 'beta' },
        { ...order, orderStatus: 'CANCELED' },
        { ...order, orderStatus: 'UNKNOWN' },
      ],
      fills: [
        ...selected.fills,
        { ...fill, tradeId: 'F3', tsEvent: null },
        { ...fill, tradeId: 'F4', strategyId: 'beta' },
        { ...fill, tradeId: 'F5', instrumentId: '000001.XSHE' },
      ],
      positions: [position, { ...position, instrumentId: '000001.XSHE' }, { ...position, strategyId: 'beta' }],
    }
    const { lines, markers, trips } = instanceTradePlan({ selected: rows, symbol }, symbol, options)
    expect(lines).toMatchObject([
      { price: 1325, title: '买 限价', body: '200/300' },
      { price: 1324.5, title: '多 200' },
    ])
    for (const line of lines) {
      expect(line).toMatchObject({ interactive: false, draggable: false, chips: [] })
      expect(parseTradeLine(line.id)).toBeNull()
    }
    expect(markers).toMatchObject([
      { time: 1, side: 'buy', price: 1324, text: '买 100' },
      { time: 2, side: 'buy', price: 1325 },
    ])
    expect(trips).toEqual([])
  })
  it('切换账户时相同成交号不能复用标记，切换品种、实例消失或快照失效时清空', () => {
    const source = instanceTradePlan(focus, symbol, options)
    const next = instanceTradePlan({ symbol, selected: { ...selected, account: 'demo-2' } }, symbol, options)
    expect(next.markers[0].id).not.toBe(source.markers[0].id)
    expect(next.lines[0].id).not.toBe(source.lines[0].id)
    for (const empty of [null, { symbol, selected: null }, { symbol: '000001.XSHE', selected }]) {
      expect(instanceTradePlan(empty, symbol, options)).toEqual({ lines: [], markers: [], trips: [] })
    }
  })
  it('保留短仓方向和高精度数量，按原图表开关分别隐藏成交文字、成交与持仓', () => {
    const short = {
      symbol,
      selected: {
        ...selected,
        orders: [],
        rawQuantitySymbols: [symbol],
        positions: [{ ...position, positionSide: 'SHORT', quantity: '0.00000001' }],
      },
    }
    const plan = instanceTradePlan(short, symbol, { ...options, labels: false })
    expect(plan.lines[0]).toMatchObject({ positionSide: 'sell', title: '空 0.00000001' })
    expect(plan.markers[0].text).toBe('')
    expect(instanceTradePlan(short, symbol, { ...options, showPosition: false, showFills: false })).toEqual({
      lines: [],
      markers: [],
      trips: [],
    })
  })
  it('合并箭头优先追到选中的第二张子单，只列命中组，忽略失效焦点、其他品种和重复成交', () => {
    const fills = ['a', 'b', 'b', 'other'].map((orderId, i) => ({
      id: String(i),
      orderId,
      instrument: i === 3 ? 'other' : symbol,
      kind: 'fill',
    }))
    const host = { ledger: { queryAll: () => fills } } as unknown as PanelHost
    const openPanelDialog = vi.fn()
    const ctx = { workspaceId: 'w', instance: { symbol, group: 'A' }, openPanelDialog } as unknown as PanelContext
    const hit = FILL_MARKER_HIT + '0'
    const merged = () => ['0', '1', '2', '3']
    expect(traceFillMarker(host, ctx, hit, merged, 'b')).toBe(true)
    expect(openPanelDialog).toHaveBeenLastCalledWith('trace', { orderId: 'b', markerOrders: ['a', 'b'] })
    traceFillMarker(host, ctx, hit, merged, 'other')
    expect(openPanelDialog).toHaveBeenLastCalledWith('trace', { orderId: 'a', markerOrders: ['a', 'b'] })
    expect(traceFillMarker(host, ctx, hit, () => [], 'b')).toBe(false)
    expect(openPanelDialog).toHaveBeenCalledTimes(2)
  })

  it('点击和右键只追踪实例已核实的台账单，陈旧的标记与无归属记录不回退到账户查询', () => {
    const queryAll = vi.fn(() => [{ id: 'other', instrument: symbol, kind: 'fill', time: 1, orderId: 'other-order' }])
    const host = { ledger: { queryAll } } as unknown as PanelHost
    const ctx = {
      workspaceId: 'w',
      instance: { group: 'A', symbol },
      openPanelDialog: vi.fn(),
    } as unknown as PanelContext
    const span = { from: 1, to: 3 }
    const hit = FILL_MARKER_HIT + instanceTradePlan(focus, symbol, options).markers[0].id
    const release = publishInstanceFocus(host, ctx, focus)
    expect(fillOrdersAt(host, ctx, span)).toEqual(['order-a'])
    expect(traceFillMarker(host, ctx, hit)).toBe(true)
    expect(traceFillMarker(host, ctx, hit, (id) => [id, 'other'], 'other-order')).toBe(true)
    expect(ctx.openPanelDialog).toHaveBeenCalledWith('trace', { orderId: 'order-a' })
    expect(traceFillMarker(host, ctx, FILL_MARKER_HIT + 'other')).toBe(false)
    release?.()
    const off = publishInstanceFocus(host, ctx, { symbol, selected: { ...selected, orders: [] } })
    expect(fillOrdersAt(host, ctx, span)).toEqual([])
    expect(traceFillMarker(host, ctx, hit)).toBe(false)
    off?.()
    const stale = publishInstanceFocus(host, ctx, null)
    expect(fillOrdersAt(host, ctx, span)).toEqual([])
    expect(queryAll).not.toHaveBeenCalled()
    stale?.()
    expect(fillOrdersAt(host, ctx, span)).toEqual(['other-order'])
  })
})

it('实例图表只取已核对的交易，关掉显示后不画，未平仓只留区间', () => {
  const closed = {
    id: 'closed',
    instrument: symbol,
    status: 'closed',
    openTime: 1,
    closeTime: 4,
    avgEntry: '10',
    avgExit: '11',
    net: '2',
  } as Trip
  const open = { ...closed, id: 'open', status: 'open', closeTime: null, avgExit: null } as const
  const selectedFocus = { ...focus, trips: [closed, open, { ...closed, instrument: 'OTHER' }] }
  const plan = instanceTradePlan(selectedFocus, symbol, options)
  expect(plan.trips).toEqual([closed, open])
  expect(planTradeLinks(plan.trips, symbol)).toEqual([
    { id: 'closed', fromTime: 1, toTime: 4, fromPrice: 10, toPrice: 11, profit: true },
  ])
  expect(instanceTradePlan(selectedFocus, symbol, { ...options, showFills: false }).trips).toEqual([])
  expect(instanceTradePlan(selectedFocus, 'OTHER', options).trips).toEqual([])
  expect(instanceTradePlan(null, symbol, options).trips).toEqual([])
})
