// SPDX-License-Identifier: AGPL-3.0-only
import { buildTrips } from '@katanaview/ledger'
import { fill, PERP, usdt } from '@katanaview/ledger/testing'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import { closedReturns } from './closed-returns'
import { tripJourney } from './trip-journey'
import type { AuditRow, BoardFill, FillCost, StrategyInstance } from './types'

beforeAll(() => activateLocale('zh-CN'))

const [trip] = buildTrips(
  [
    fill('l1', 'buy', '1', '100', 1000, { fees: [usdt('0.1')] }),
    fill('l2', 'sell', '1', '110', 5000, { fees: [usdt('0.1')] }),
  ],
  PERP,
  { accountId: 'test', instrument: 'BTC' },
  'fifo',
  'net',
)
const [{ trades }] = closedReturns([trip])
const trade = trades[0]

const engineFill = (tradeId: string, ledgerId: string, clientOrderId: string, side: string): BoardFill =>
  ({
    instrumentId: trip.instrument,
    clientOrderId,
    tradeId,
    ledgerId,
    orderSide: side,
    lastQty: '1',
    lastPx: '100',
    tsEvent: 1000,
  }) as unknown as BoardFill
const order = (clientOrderId: string, side: string) =>
  ({
    instrumentId: trip.instrument,
    clientOrderId,
    orderSide: side,
    quantity: '1',
    orderType: 'MARKET',
    price: null,
    orderStatus: 'FILLED',
    tsLast: 1100,
  }) as never

const instance = (patch: Partial<StrategyInstance>): StrategyInstance =>
  ({
    id: 'x',
    symbols: [trip.instrument],
    positions: [],
    orders: [],
    fills: [],
    audit: [],
    ...patch,
  }) as unknown as StrategyInstance

describe('一笔交易的经过', () => {
  it('信号永远写引擎没记；下单、成交、入账各用有的数', () => {
    const audit: AuditRow[] = [
      { id: 't1', time: 900, label: '下单意图', detail: 'x', clientOrderId: 'o1', stage: 'intent' },
      { id: 't2', time: 950, label: '网关', detail: '放行', clientOrderId: 'o1', stage: 'gate' },
      { id: 't3', time: 6000, label: '入账', detail: '1 笔', clientOrderId: 'o2', stage: 'ledger' },
    ]
    const stages = tripJourney(
      trade,
      instance({
        fills: [engineFill('t-1', 'l1', 'o1', 'BUY'), engineFill('t-2', 'l2', 'o2', 'SELL')],
        orders: [order('o1', 'BUY'), order('o2', 'SELL')],
      }),
      audit,
      new Map<BoardFill, FillCost>(),
    )
    const by = Object.fromEntries(stages.map((stage) => [stage.id, stage]))
    expect(by.signal).toMatchObject({ missing: true, lines: [] })
    expect(by.order.missing).toBe(false)
    expect(by.order.lines.map((line) => line.text)).toEqual(expect.arrayContaining(['下单意图', '网关']))
    expect(by.fill.lines).toHaveLength(2)
    expect(by.fill.lines[0].text).toContain('开仓')
    expect(by.fill.lines[1].text).toContain('平仓')
    expect(by.ledger.lines[0].text).toContain('净盈亏')
    expect(by.ledger.lines.map((line) => line.text)).toContain('入账')
  })

  it('引擎没有这些成交和委托时，下单段直说引擎没记，成交仍按台账列出', () => {
    const stages = tripJourney(trade, instance({}), [], new Map())
    expect(stages.find((stage) => stage.id === 'order')).toMatchObject({ missing: true, lines: [] })
    const fills = stages.find((stage) => stage.id === 'fill')!
    expect(fills.lines).toHaveLength(2)
    expect(fills.lines[0].detail).toBe('手续费引擎没记')
  })
})
