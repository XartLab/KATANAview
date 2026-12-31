// SPDX-License-Identifier: AGPL-3.0-only
import * as hegel from '@hegeldev/hegel'
import * as gs from '@hegeldev/hegel/generators'
import { expect, it } from 'vite-plus/test'
import type { TargetPortfolio } from '../../kit/order/targets'
import type { RebalanceRow } from '../../ledger-tables/rebalance'
import { comparablePortfolios, portfolioDrift, rebalanceGaps, remainingQuantity } from './portfolio-drift'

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

type TrialRow = Parameters<typeof rebalanceGaps>[0][number]['row']
function trialRow(
  instrument: string,
  projected: number,
  target: number,
  delta: string,
  trade: TrialRow['trade'],
  noTrade: RebalanceRow['noTrade'] = null,
) {
  return { ...holding(instrument, projected, projected, target), delta, trade, noTrade }
}
function proposal(
  side: 'sell' | 'buy',
  qty: string,
  value: string,
  assigned: string[],
): NonNullable<TrialRow['trade']> {
  return {
    side,
    qty,
    value,
    allocations: assigned.map((qty, i) => ({ accountId: String(i), qty })),
    rounded: false,
    capped: false,
    limit: null,
  }
}
function preview(rows: ReturnType<typeof trialRow>[]) {
  const { entries } = portfolioDrift(rows, '10000')
  return rebalanceGaps(entries, '10000', ['0', '1'])
}

it('试算按实际分配额和合约乘数算剩余偏离，最大缺口排在最前，两侧不轧差', () => {
  const result = preview([
    trialRow('C', 0, 0.4, '200', proposal('buy', '200', '4000', ['200'])),
    trialRow('A', 0.1, 0.3, '100', proposal('buy', '100', '2000', ['20', '40'])),
    trialRow('B', 0.25, 0.2, '-50', { ...proposal('sell', '30', '300', ['30']), capped: true }),
  ])
  expect(result.totals).toEqual({ drift: 0.1, increase: '800', decrease: '200', buys: '5200', sells: '300' })
  expect(result.open).toBe(2)
  expect(result.items.map((item) => [item.row.instrument, item.share, item.reasons])).toEqual([
    ['A', 0.8, ['unassigned']],
    ['B', 0.2, ['sellable']],
    ['C', 0, []],
  ])
  expect(result.items[0].outcome).toMatchObject({ assigned: '60', remaining: '40', drift: -0.08, weight: 0.22 })
  expect(result.items[1].outcome).toMatchObject({ assigned: '-30', remaining: '-20', drift: 0.02, weight: 0.22 })
})

it('整手尾差和未选账户分开识别，买入没有分配时保留整个缺口', () => {
  const rounded = { ...proposal('buy', '200', '2000', ['200']), rounded: true }
  const result = preview([
    trialRow('A', 0, 0.225, '225', rounded),
    trialRow('B', 0, 0.225, '225', { ...rounded, allocations: [] }),
  ])
  expect(result.items[0]).toMatchObject({ reasons: ['unassigned', 'lot'], outcome: { weight: 0, remaining: '225' } })
  expect(result.items[1]).toMatchObject({ reasons: ['lot'], outcome: { weight: 0.2, remaining: '25' } })
  expect(result.items[0].outcome?.quantities).toEqual({ unassigned: '200', lot: '25' })
  expect(result.items[1].outcome?.quantities).toEqual({ lot: '25' })
  expect(result.totals).toMatchObject({ increase: '2500', buys: '2000' })
})

it('阈值内、申报量和可卖限制未生成试算单时，保留金额和方向；价格限制单独提示', () => {
  const result = preview([
    trialRow('A', 0.1, 0.105, '5', null, 'within'),
    trialRow('B', 0.1, 0.12, '20', null, 'lessThanLot'),
    trialRow('C', 0.4, 0.2, '-200', null, 'noAvail'),
    trialRow('D', 0, 0.1, '100', { ...proposal('buy', '100', '1000', ['100']), limit: 'up' }),
  ])
  expect(result.items.map((item) => item.reasons)).toEqual([['sellable'], ['lot'], ['within'], ['up']])
  expect(result.open).toBe(3)
  expect(result.totals).toMatchObject({ drift: 0.225, increase: '250', decrease: '2000' })
  expect(result.items[3]).toMatchObject({ open: false, outcome: { weight: 0.1, remaining: '0' } })
})

it('错账户、重复分配、超分和错误方向都不能当成已经到位，无法核平不显示合计或占比', () => {
  const trade = proposal('buy', '100', '1000', ['50'])
  for (const bad of [
    { ...trade, allocations: [{ accountId: 'other', qty: '10' }] },
    { ...trade, allocations: [...trade.allocations, ...trade.allocations] },
    proposal('buy', '100', '1000', ['101']),
    proposal('sell', '100', '1000', ['50']),
    proposal('buy', '100', 'bad', ['20']),
  ]) {
    const result = preview([trialRow('A', 0, 0.1, '100', trade), trialRow('B', 0, 0.1, '100', bad)])
    expect(result.unknown).toBe(1)
    expect(result.totals).toBeNull()
    expect(result.items[0].share).toBeNull()
    expect(result.items[1]).toMatchObject({ reasons: ['unknown'], outcome: null })
  }
})

it(
  'Hegel 两个账户任意分配买卖数量，已分配与缺口相加还原原始目标，整手余量不归给账户',
  () =>
    hegel.test(
      (tc) => {
        const draw = (minValue: number, maxValue: number) => tc.draw(gs.integers({ minValue, maxValue }))
        const qty = draw(1, 6) * 100
        const delta = qty + draw(0, 99)
        const a = draw(0, qty),
          b = draw(0, qty - a)
        const sign = tc.draw(gs.booleans()) ? 1 : -1
        const target = sign === 1 ? delta / 1000 : 0
        const trade = proposal(
          sign === 1 ? 'buy' : 'sell',
          String(qty),
          String(qty * 10),
          [a, b].filter((q) => q > 0).map(String),
        )
        const { items, totals } = preview([
          trialRow('A', sign === 1 ? 0 : delta / 1000, target, String(sign * delta), {
            ...trade,
            rounded: qty < delta,
          }),
        ])
        const remaining = delta - a - b
        expect(items[0].outcome).toMatchObject({
          assigned: String(sign * (a + b)),
          remaining: String(sign * remaining),
        })
        expect(items[0].outcome?.amount.toFixed()).toBe(String(sign * remaining * 10))
        expect(totals?.drift).toBeCloseTo(remaining / 1000, 10)
        expect(Number(items[0].outcome?.quantities.lot ?? 0)).toBe(delta - qty)
        expect(Number(items[0].outcome?.quantities.unassigned ?? 0)).toBe(qty - a - b)
      },
      { testCases: 100 },
    ),
  30000,
)
