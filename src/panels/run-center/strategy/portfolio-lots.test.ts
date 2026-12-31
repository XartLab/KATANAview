// SPDX-License-Identifier: AGPL-3.0-only
import '../../../i18n/test-locale'
import { expect, it } from 'vite-plus/test'
import type { BookInput, InstrumentSpec } from '@katanaview/ledger'
import { buildRebalance, tradeRules, type RebalanceInput } from '../../ledger-tables/rebalance'
import { fitLots, lotChoices, lotFees } from './portfolio-lots'

const assets = [
  { current: 0.4, goal: 0.4, locked: false },
  { current: 0.4, goal: 0.4, locked: false },
]
const rules = { limit: 1, turnover: 2, risk: 1, feeBp: 0 }
const cov = [
  [0.0001, 0],
  [0, 0.0004],
]

it('整手同时交换，保留预留现金，跟踪和换手限制直接参与搜索', () => {
  const choices = [
    [0.4, 0.5, 0.6],
    [0.4, 0.3, 0.2],
  ]
  const solve = (extra = {}) => fitLots(choices, assets, [0.55, 0.25], cov, { ...rules, ...extra })
  expect(solve()?.weights).toEqual([0.6, 0.2])
  expect(solve({ maxTracking: 0.0025 })?.weights).toEqual([0.5, 0.3])
  expect(solve({ maxTracking: 0 })?.weights).toEqual([0.4, 0.4])
  expect(solve({ turnover: 0 })?.weights).toEqual([0.4, 0.4])
  expect(fitLots([[0.6], [0.2]], assets, [0.6, 0.2], cov, { ...rules, feeBp: 1 })).toBeNull()
  expect(fitLots([[0.6], [0.2]], assets, [0.6, 0.2], cov, { ...rules, maxTracking: 0 })).toBeNull()
  expect(fitLots([[0.6], []], assets, [0.6, 0.2], cov, rules)).toBeNull()
})

const ref = '600519.XSHG'
const spec: InstrumentSpec = {
  ref,
  kind: 'stock',
  base: 'X',
  quote: 'CNY',
  tickSize: '0.01',
  contractSize: '1',
  qtyStep: '100',
  allowShort: false,
  rev: 0,
  deletedAt: null,
}
const book: BookInput = {
  liveOrders: [],
  prices: new Map([[ref, '10']]),
  specs: new Map([[ref, spec]]),
  classOf: () => null,
  accounts: [
    {
      id: 'a',
      name: '账户',
      source: 'manual',
      currency: 'CNY',
      positionMode: 'netting',
      costMethod: 'fifo',
      external: null,
      archivedAt: null,
      createdAt: 0,
      rev: 0,
      deletedAt: null,
    },
  ],
  positions: [
    {
      accountId: 'a',
      instrument: ref,
      leg: 'net',
      qty: '1000',
      avgPrice: '10',
      lots: [{ id: 'L', direction: 'long', qty: '1000', price: '10', time: 1 }],
      realizedPnl: [],
      fees: [],
    },
  ],
  sellable: () => ({ available: '300', t1Locked: '700', reserved: '0' }),
}
const input: RebalanceInput = {
  book,
  rules: tradeRules(book.specs, () => undefined, 0),
  threshold: 0,
  target: {
    id: 't',
    name: '测试',
    source: { kind: 'manual' },
    mode: 'weights',
    currency: 'CNY',
    accountIds: ['a'],
    items: [{ instrument: ref, value: '45', locked: false }],
    updatedAt: 0,
  },
}
it('整手沿用再平衡台的可卖量、分配、限价与锁定，不能让不可用份额解锁', () => {
  const allowed = (data: RebalanceInput) => lotChoices(data, buildRebalance(data), [0.45], 1)[0]
  const rows = allowed(input)
  expect([...rows.keys()].sort((a, b) => a - b)).toEqual([0.7, 1])
  expect(rows.get(0.7)?.trade?.allocations).toMatchObject([{ accountId: 'a', qty: '300' }])
  const atLimit = { ...input, rules: { ...input.rules, priceLimit: () => ({ up: '12', down: '10' }) } }
  expect([...allowed(atLimit).keys()]).toEqual([1])
  const locked = { ...input, target: { ...input.target, items: [{ ...input.target.items[0], locked: true }] } }
  expect(allowed(locked).size).toBe(0)
})

it('账户佣金逐账户保底，卖出税费另计；没有费率时不默认为免费', () => {
  const groups = lotChoices(input, buildRebalance(input), [0.45], 1)
  expect(lotFees(input, groups, '10000', 'taker')).toBeNull()
  const account: BookInput['accounts'][number] = {
    ...book.accounts[0],
    source: 'paper',
    paper: {
      market: 'ashare',
      initialCash: '10000',
      commissionRate: '0.0001',
      commissionMin: '5',
      stampRate: '0.001',
      transferRate: '0',
      resets: 0,
      lastResetAt: null,
    },
  }
  const fees = lotFees({ ...input, book: { ...book, accounts: [account] } }, groups, '10000', 'taker')
  expect(fees?.[0].get(0.7)).toBeCloseTo((5 + 3) / 10000)
  expect(fees?.[0].get(1)).toBe(0)
})
