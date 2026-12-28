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
const order = (clientOrderId: string, side: string, patch = {}) =>
  ({
    instrumentId: trip.instrument,
    clientOrderId,
    orderSide: side,
    quantity: '1',
    orderType: 'MARKET',
    price: null,
    orderStatus: 'FILLED',
    tsLast: 1100,
    ...patch,
  }) as never

/** 台账追踪出来的一行：账户、品种、实例都齐。 */
const traced = (
  row: Pick<AuditRow, 'id' | 'time' | 'label' | 'detail' | 'clientOrderId' | 'stage'>,
  patch = {},
): AuditRow => ({
  ...row,
  accountId: trip.accountId,
  instrumentId: trip.instrument,
  instanceId: 'x',
  ...patch,
})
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
  it('别的账户、品种、实例的同号单不混进来', () => {
    const base = { id: 'm', time: 900, label: '确认', detail: '本单', clientOrderId: 'o1', stage: 'venue' } as const
    const audit = [
      traced(base),
      traced({ ...base, detail: '别的账户' }, { accountId: 'other' }),
      traced({ ...base, detail: '别的品种' }, { instrumentId: 'ETH' }),
      traced({ ...base, detail: '别的实例' }, { instanceId: 'y' }),
      traced({ ...base, detail: '没写品种' }, { instrumentId: undefined }),
    ]
    const other = { ...engineFill('t-9', 'l1', 'o9', 'BUY'), instrumentId: 'ETH' }
    const fills = [other, engineFill('t-1', 'l1', 'o1', 'BUY')]
    const [open] = tripJourney(trade, instance({ fills }), audit, new Map<BoardFill, FillCost>())
    expect(open!.stages[0]!.lines.map((line) => line.detail)).toEqual(['本单'])
  })

  it('分批平仓的入账时间写最晚那笔，不管审计记录怎么排', () => {
    const row = (id: string, time: number) =>
      traced({ id, time, label: '入账', detail: '1 笔', clientOrderId: 'o2', stage: 'ledger' })
    const fills = [engineFill('t-2', 'l2', 'o2', 'SELL')]
    for (const audit of [
      [row('late', 3000), row('early', 2000)],
      [row('early', 2000), row('late', 3000)],
    ]) {
      const phases = tripJourney(trade, instance({ fills }), audit, new Map<BoardFill, FillCost>())
      expect(phases[1]!.stages[2]!.lines[0]!.time).toBe(3000)
    }
  })

  it('开仓、平仓分两段，各写下单、成交、入账；单子类型、入账多少钱都说成话', () => {
    const audit: AuditRow[] = [
      traced({ id: 't1', time: 900, label: '策略要求下单', detail: 'x', clientOrderId: 'o1', stage: 'intent' }),
      traced({ id: 't2', time: 950, label: '下单前检查', detail: '放行', clientOrderId: 'o1', stage: 'gate' }),
      traced({ id: 't3', time: 6000, label: '入账', detail: '1 笔', clientOrderId: 'o2', stage: 'ledger' }),
    ]
    const phases = tripJourney(
      trade,
      instance({
        fills: [engineFill('t-1', 'l1', 'o1', 'BUY'), engineFill('t-2', 'l2', 'o2', 'SELL')],
        orders: [order('o1', 'BUY'), order('o2', 'SELL', { orderType: 'STOP_MARKET', triggerPrice: '110' })],
      }),
      audit,
      new Map<BoardFill, FillCost>(),
    )
    const texts = phases.map(({ id, stages }) => [
      id,
      ...stages.map((stage) => stage.lines.map((line) => [line.text, line.detail ?? ''].join('｜'))),
    ])
    expect(texts).toEqual([
      [
        'open',
        ['策略要求下单｜', '下单前检查：放行｜', '买 1，市价单｜已成交 · 单号 o1'],
        ['开仓 1，成交价 100｜手续费引擎没记'],
        ['1 笔开仓成交记进台账，还没有盈亏｜'],
      ],
      [
        'close',
        ['卖 1，止损市价单，触发价 110｜已成交 · 单号 o2'],
        ['平仓 1，成交价 110｜手续费引擎没记'],
        ['1 笔平仓成交记进台账，净盈亏 +9.80 USDT｜毛盈亏 +10.00 USDT，开平手续费共 0.2 USDT'],
      ],
    ])
  })

  it('引擎没有这些成交和委托时，下单段空着（界面写引擎没记），成交仍按台账列出', () => {
    const phases = tripJourney(trade, instance({}), [], new Map())
    for (const { stages } of phases) {
      expect(stages.find((stage) => stage.id === 'order')?.lines).toEqual([])
      expect(stages.find((stage) => stage.id === 'fill')?.lines).toHaveLength(1)
    }
    expect(phases[0].stages[1].lines[0].detail).toBe('手续费引擎没记')
  })
})
