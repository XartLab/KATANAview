// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { TargetPortfolio } from '../../kit/order/targets'
import type { RebalanceRow } from '../../ledger-tables/rebalance'
import { comparablePortfolios, portfolioDrift, remainingQuantity } from './portfolio-drift'

function holding(instrument: string, actualWeight: number, projectedWeight: number, targetWeight: number) {
  return { instrument, state: 'ok' as const, inTarget: true, actualWeight, projectedWeight, targetWeight }
}

it('增减两个方向的权重缺口不对冲，按含在途后的绝对偏离排序，不改变原表', () => {
  const rows = [holding('A', 0.6, 0.54, 0.5), holding('B', 0.4, 0.44, 0.5)]
  const { entries, totals } = portfolioDrift(rows, '10000')
  expect(totals).toEqual({ before: 0.2, after: 0.1, improvement: 0.1, increase: '600', decrease: '400', covered: 1 })
  expect(entries).toMatchObject([
    { row: { instrument: 'B' }, actual: -0.1, projected: -0.06, improvement: 0.04, adjustment: '600', share: 0.6 },
    { row: { instrument: 'A' }, actual: 0.1, projected: 0.04, improvement: 0.06, adjustment: '-400', share: 0.4 },
  ])
  expect(rows[0].instrument).toBe('A')
})

it('挂单越过目标，按绝对偏离判断变差、持平和已补足，不把在途再算一遍', () => {
  const rows = [holding('A', 0.3, 0.05, 0.2), holding('B', 0.2, 0.4, 0.3), holding('C', 0.5, 0.4, 0.4)]
  const { entries, totals } = portfolioDrift(rows, '800')
  expect(entries.map((item) => item.improvement)).toEqual([-0.05, 0, 0.1])
  expect(totals).toMatchObject({ improvement: 0.05, increase: '120', decrease: '80' })
  expect(entries[2]).toMatchObject({ adjustment: '0', share: 0 })
})

it('未配置不代表目标为零，显式清仓与计划新增的品种都参与；缺口逐项保留原因', () => {
  const unavailable: RebalanceRow['state'][] = ['noSpec', 'noQuote', 'otherCurrency', 'notional', 'short']
  const { entries, excluded, totals } = portfolioDrift(
    [
      holding('A', 0.2, 0.1, 0),
      holding('B', 0, 0, 0.1),
      { ...holding('C', 0.8, 0.8, 0), inTarget: false, targetWeight: null },
      { ...holding('D', 0, 0, 0), projectedWeight: null },
      { ...holding('E', 0, 0, 0), actualWeight: NaN },
      ...unavailable.map((state) => ({ ...holding(state, 1, 1, 0), state })),
    ],
    '1500.75',
  )
  expect(entries).toHaveLength(2)
  expect(excluded.map((item) => item.reason)).toEqual(['noTarget', 'noWeight', 'noWeight', ...unavailable])
  expect(totals).toMatchObject({ before: 0.3, after: 0.2, increase: '150.075', decrease: '150.075', covered: 0.2 })
})

it('全数到位不分摊占比，无估值基数、无可比项都不报零偏离', () => {
  const rows = [holding('A', 1, 0.5, 0.5)]
  const complete = portfolioDrift(rows, '100')
  expect(complete.entries[0].share).toBeNull()
  expect(complete.totals).toMatchObject({ after: 0, improvement: 0.5, increase: '0', decrease: '0' })
  for (const base of [null, '0', '-1', 'bad']) {
    const result = portfolioDrift(rows, base)
    expect(result.totals).toBeNull()
    expect(result.excluded[0].reason).toBe('noBase')
  }
  expect(portfolioDrift([], '100').totals).toBeNull()
})

it('试算余量只扣各账户实际获得的分配，未分配、整手尾差和可卖受限都保留', () => {
  expect(remainingQuantity('310.25', { side: 'buy', allocations: [{ qty: '100' }, { qty: '200' }] })).toBe('10.25')
  expect(remainingQuantity('-520', { side: 'sell', allocations: [{ qty: '200' }] })).toBe('-320')
  expect(remainingQuantity('50', { side: 'buy', allocations: [] })).toBe('50')
  expect(remainingQuantity('-25', null)).toBe('-25')
  expect(remainingQuantity(null, null)).toBeNull()
  expect(remainingQuantity('10', { side: 'buy', allocations: [{ qty: '-2' }] })).toBeNull()
})

it('参考计划逐账户核对且必须有共同可估值品种，不能因为同名跨账户、跨币种或用数量当权重', () => {
  const target: TargetPortfolio = {
    id: 'current',
    name: 'A',
    currency: 'CNY',
    accountIds: ['a', 'b'],
    mode: 'weights',
    source: { kind: 'manual' },
    items: [{ instrument: 'A', value: '20', locked: false }],
    updatedAt: 0,
  }
  const reference = { ...target, id: 'reference', accountIds: ['b', 'a'] }
  const plans: TargetPortfolio[] = [
    target,
    reference,
    { ...target, id: 'wrong', accountIds: ['a', 'c'] },
    { ...target, id: 'duplicate', accountIds: ['a', 'a'] },
    { ...target, id: 'other', currency: 'USD' },
    { ...target, id: 'qty', mode: 'qty' },
    { ...target, id: 'unpriced', items: [{ instrument: 'B', value: '50', locked: false }] },
  ]
  expect(
    comparablePortfolios(target, plans, [
      { instrument: 'A', state: 'ok' },
      { instrument: 'B', state: 'noQuote' },
    ]),
  ).toEqual([reference])
})
