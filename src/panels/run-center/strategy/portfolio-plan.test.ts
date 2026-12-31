// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { type Account, type BookInput, type InstrumentSpec, type Order } from '@katanaview/ledger'
import { buildRebalance, type RebalanceInput } from '../../ledger-tables/rebalance'
import { openSimulation } from './portfolio-matching-gateway'
import { simulatePlan, type PlanFunding } from './portfolio-plan'
import {
  fundLocks,
  sellLock,
  bindPlanDepth,
  cancelPlan,
  confirmPlan,
  copyPlan,
  matchedHolding,
  matchedTargets,
  outstanding,
  runPlan,
  type MatchedDepth,
} from './portfolio-matching'

const instruments = ['600000.XSHG', '000001.XSHE']
const [x, y] = instruments
const account = (id: string): Account => ({
  id,
  name: id,
  source: 'paper',
  currency: 'CNY',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt: null,
  createdAt: 1,
  rev: 0,
  deletedAt: null,
  paper: {
    market: 'ashare',
    initialCash: '99999',
    commissionRate: '0.0001',
    commissionMin: '5',
    stampRate: '0.001',
    transferRate: '0',
    resets: 0,
    lastResetAt: null,
  },
})
const specs = new Map<string, InstrumentSpec>(
  instruments.map((ref) => [
    ref,
    {
      ref,
      kind: 'stock',
      base: ref,
      quote: 'CNY',
      tickSize: '0.01',
      contractSize: '1',
      qtyStep: '100',
      allowShort: false,
      rev: 0,
      deletedAt: null,
    },
  ]),
)
const book: BookInput = {
  accounts: [account('A'), account('B')],
  specs,
  positions: [
    {
      accountId: 'A',
      instrument: x,
      leg: 'net',
      qty: '200',
      avgPrice: '10',
      lots: [{ id: 'L', direction: 'long', qty: '200', price: '10', time: 1 }],
      realizedPnl: [],
      fees: [],
    },
  ],
  liveOrders: [],
  prices: new Map([
    [x, '10'],
    [y, '10'],
  ]),
  classOf: () => null,
  sellable: ({ qty }) => ({ available: qty, t1Locked: '0', reserved: '0' }),
}
const input: RebalanceInput = {
  book,
  rules: { lot: () => ({ step: '100', min: '100' }), priceLimit: () => null, fee: () => null },
  threshold: 0,
  target: {
    id: 'p',
    accountIds: ['A', 'B'],
    name: '组合',
    currency: 'CNY',
    mode: 'weights',
    source: { kind: 'manual' },
    items: instruments.map((instrument) => ({ instrument, value: '50', locked: false })),
    updatedAt: 0,
  },
}
const funds = (a: string, b: string): PlanFunding => ({
  margins: new Map(
    [
      ['A', a],
      ['B', b],
    ].map(([accountId, spotAvailable]) => [
      accountId,
      { accountId, spotAvailable, currency: 'CNY', priceStoppedAt: null, fundsKnown: true, reached: false },
    ]),
  ),
})
const rules = { risk: 1, feeBp: 0, turnover: 1, limit: 1, maxTracking: 0 }
function plan(funding: PlanFunding, data = input, salePct = 100) {
  const trial = buildRebalance(data)
  return simulatePlan(
    data,
    trial.rows,
    funding,
    trial.summary.base!,
    instruments.map((instrument) => ({
      current: trial.rows.find((r) => r.instrument === instrument)!.projectedWeight!,
      goal: 0.5,
      locked: false,
    })),
    [
      [0.01, 0],
      [0, 0.01],
    ],
    rules,
    salePct,
  )
}

it('多账户新建仓按本户资金分配，逐单计佣金与印花税，账户和原始目标不写回', () => {
  const funding = funds('0', '1005')
  const before = JSON.stringify(input)
  const result = plan(funding)!
  expect(result.orders.map((o) => [o.accountId, o.instrument, o.side, o.qty.toFixed(), o.fee.toFixed()])).toEqual([
    ['A', x, 'sell', '100', '6'],
    ['B', y, 'buy', '100', '5'],
  ])
  expect(result.accounts.map((a) => a.cash?.toFixed())).toEqual(['994', '0'])
  expect(result.cost.toFixed()).toBe('11')
  expect(result.weights).toEqual([0.5, 0.5])
  expect(result.failures).toMatchObject({ tracking: false, turnover: false, reserve: false })
  expect(result.remaining?.toFixed()).toBe('994')
  const target = { ...input.target, items: [input.target.items[0], { ...input.target.items[1], value: '0' }] }
  const short = plan(funds('0', '0'), { ...input, target })!
  expect(short.reserve.toFixed()).toBe('1000')
  expect(short.failures.reserve).toBe(true)
  expect(JSON.stringify(input)).toBe(before)
  expect(funding.margins?.get('B')?.spotAvailable).toBe('1005')
})

it('现金按户隔离，未达到含费一手不借同组另一个账户的钱，卖单不足时重算风险', () => {
  const result = plan(funds('0', '1004.99'))!
  expect(result.orders.map((o) => o.side)).toEqual(['sell'])
  expect(result.entries[1].issues.has('cash')).toBe(true)
  expect(result.failures.tracking).toBe(true)
  expect(result.risk.tracking).toBeCloseTo(0.05)
  expect(plan(funds('11', '0'))!.orders.map((o) => o.side)).toEqual(['sell', 'buy'])
  expect(plan(funds('11', '0'), input, 50)!.orders).toHaveLength(0)
})

it('冻结卖量、T+1、反向挂单与涨跌停不会变成本次成交，不使用其他环境的余额', () => {
  const funding = funds('0', '1005')
  const sale = (available: string, reserved: string) =>
    plan(funding, { ...input, book: { ...book, sellable: () => ({ available, t1Locked: '0', reserved }) } })!
  expect(sale('100', '100').orders.some((o) => o.side === 'sell')).toBe(false)
  expect(sale('0', '0').orders.some((o) => o.side === 'sell')).toBe(false)
  const working: Order = {
    batchId: 'test',
    origin: 'ui',
    id: '1',
    type: 'limit',
    accountId: 'A',
    instrument: x,
    side: 'buy',
    price: '10',
    qty: '150',
    filledQty: '50',
    state: 'partial',
    stopPrice: null,
    avgPrice: '10',
    createdAt: 1,
    endedAt: null,
    comment: '',
    tif: null,
    exchangeOrderId: null,
    deletedAt: null,
    rev: 0,
  }
  const conflict = plan(funding, { ...input, book: { ...book, liveOrders: [working] } })!
  expect(conflict.entries[0].issues.has('opposite')).toBe(true)
  expect(conflict.entries[0].row.projected).toBe('300')
  expect(
    plan(funding, { ...input, rules: { ...input.rules, priceLimit: () => ({ up: '10', down: '10' }) } })!.orders,
  ).toHaveLength(0)
  expect(
    plan(funding, { ...input, book: { ...book, accounts: [account('A'), { ...account('B'), source: 'live' }] } }),
  ).toBeNull()
  expect(plan({})!.failures.funding).toBe(true)
})

it('模拟引擎按身份与币种读取可用款，挂买已占资金不重复冻结', () => {
  const data = {
    ...input,
    book: {
      ...book,
      accounts: [
        account('A'),
        {
          ...account('B'),
          source: 'sim' as const,
          paper: null,
          external: { provider: 'engine', ref: 'engine:sim2:demo' },
        },
      ],
    },
  }
  const funding: PlanFunding = {
    ...funds('0', '5000'),
    positionAccount: {
      engine: 'A',
      env: 'demo',
      account: {
        accountId: 'sim2',
        pnl: [],
        unattributed: [],
        balances: [
          { currency: 'USDT', free: '200', locked: '0', total: '200' },
          { currency: 'CNY', free: '1000', locked: '700', total: '1700' },
        ],
      },
    },
  }
  expect(plan(funding, data)!.accounts[1].cash?.toFixed()).toBe('0')
  expect(
    plan({ ...funding, positionAccount: { ...funding.positionAccount!, env: 'live' } }, data)!.accounts[1].cash,
  ).toBeNull()
})

it('纸盘按滑点后价格与手续费预检整手，不把初始资本当成可用款', () => {
  const b = account('B')
  const data = {
    ...input,
    book: { ...book, accounts: [account('A'), { ...b, paper: { ...b.paper!, slippageBps: '10' } }] },
  }
  expect(plan(funds('0', '1005'), data)!.orders).toHaveLength(1)
  const buy = plan(funds('0', '1006'), data)!.orders[1]
  expect([buy.price.toFixed(), buy.slip.toFixed(), buy.after.toFixed()]).toEqual(['10.01', '1', '0'])
})

const depth = (instrument: string): MatchedDepth => ({
  instrument,
  time: 1000,
  source: 'sim',
  bids: [
    { price: 10, amount: 40 },
    { price: 9.99, amount: 60 },
  ],
  asks: [{ price: 10.01, amount: 300 }],
})
const isolated = () => copyPlan(input, plan(funds('0', '1005'))!, '2000', 0)!

it('先锁定再确认，逐档成交、撤单及未覆盖缺口仅更新隔离副本', () => {
  const before = JSON.stringify(input)
  const seed = isolated()
  const ready = bindPlanDepth(seed, [depth(x), depth(y)])
  expect(runPlan(ready, false)).toBe(ready)
  expect(confirmPlan(seed)).toBe(seed)
  const first = runPlan(confirmPlan(ready), true)
  expect(first.fills.map((f) => [f.id, f.price.toFixed(), f.qty.toFixed(), f.cash.toFixed()])).toEqual([
    [1, '10', '40', '394.6'],
  ])
  expect(outstanding(first.orders[0]).toFixed()).toBe('60')
  const [partial] = matchedTargets(first)
  expect([partial.quantity, partial.gap, partial.working, partial.uncovered].map((n) => n.toFixed())).toEqual([
    '160',
    '-60',
    '-60',
    '0',
  ])
  const cancelled = cancelPlan(first, 1)
  expect(matchedTargets(cancelled)[0].uncovered.toFixed()).toBe('-60')
  expect(cancelled.orders[1].cancelled).toBe(false)
  expect(runPlan(cancelPlan(first), false).fills).toHaveLength(1)
  expect(first.orders[0].cancelled).toBe(false)
  expect(ready.books.get(x)?.bids[0].qty.toFixed()).toBe('40')
  expect(JSON.stringify(input)).toBe(before)
})

it('按实际成交金额累计最低佣金，现金不足不能透支，买入股票当日不可卖', () => {
  const buyBook = {
    ...depth(y),
    bids: [{ price: 9.99, amount: 100 }],
    asks: [
      { price: 10, amount: 40 },
      { price: 10.01, amount: 60 },
    ],
  }
  const finished = runPlan(confirmPlan(bindPlanDepth(isolated(), [depth(x), buyBook])), false)
  const [sale, buy] = finished.orders
  expect([sale.filled, sale.amount, sale.fee].map((n) => n.toFixed())).toEqual(['100', '999.4', '5.9994'])
  expect(finished.funds[0].cash?.toFixed()).toBe('993.4006')
  expect(buy.filled.toFixed()).toBe('99')
  expect(buy.reason).toBe('cash')
  expect(finished.funds[1].cash?.toFixed()).toBe('9.41')
  const p = matchedHolding(buy)
  expect([p.held, p.available, p.locked].map((n) => n.toFixed())).toEqual(['99', '0', '99'])
  expect(matchedTargets(finished)[1].gap.toFixed()).toBe('1')
  expect(runPlan(finished, false).fills).toEqual(finished.fills)
})

it('同品种同一档不重复分配给两个账户，同价按分账户的模拟委托顺序消费', () => {
  const data = { ...input, book: { ...book, positions: [...book.positions, { ...book.positions[0], accountId: 'B' }] } }
  const copy = copyPlan(data, plan(funds('0', '0'), data)!, '4000', 0)!
  const result = runPlan(confirmPlan(bindPlanDepth(copy, [{ ...depth(x), bids: [{ price: 10, amount: 150 }] }])), false)
  expect(result.fills.map((f) => [f.account, f.qty.toFixed()])).toEqual([
    ['A', '100'],
    ['B', '50'],
  ])
  expect(result.orders[1].reason).toBe('depth')
  expect(runPlan(result, false).fills).toHaveLength(2)
})

it('无有效盘口、价格越限或实盘账户均不得按参考价成交', () => {
  const copy = isolated()
  const expensive = runPlan(confirmPlan(bindPlanDepth(copy, [depth(y)])), false)
  expect(expensive.orders[1].reason).toBe('cash')
  expect(expensive.fills).toHaveLength(0)
  const crossed = bindPlanDepth(copy, [{ ...depth(x), asks: [{ price: 9, amount: 100 }] }])
  expect(confirmPlan(crossed).confirmed).toBe(false)
  const limited = { ...copy, orders: copy.orders.map((o) => ({ ...o, limits: { down: '10.01', up: '12' } })) }
  const result = runPlan(confirmPlan(bindPlanDepth(limited, [depth(x)])), false)
  expect(result.fills).toEqual([])
  expect(result.orders.map((o) => o.reason)).toEqual(['price', 'depth'])
  const staged = plan(funds('0', '1005'))!
  expect(
    copyPlan(
      input,
      { ...staged, accounts: staged.accounts.map((w) => ({ ...w, account: { ...w.account, source: 'live' } })) },
      '2000',
      0,
    ),
  ).toBeNull()
})

it('隔离网关按序重放成交、改价和撤单，现金、卖单锁定与目标差不重复记账', () => {
  const storage = new Map<string, string>()
  const store = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storage.set(k, v)
    },
    removeItem: (k: string) => {
      storage.delete(k)
    },
  }
  const seed = bindPlanDepth(isolated(), [depth(x), depth(y)])
  const gateway = openSimulation(seed, store, 'one')!
  expect(gateway.dispatch({ action: 'next' })).toBe(true)
  expect(gateway.dispatch({ action: 'amend', id: 1, price: '10.005' })).toBe(false)
  expect(gateway.dispatch({ action: 'amend', id: 1, price: '10' })).toBe(true)
  expect(gateway.dispatch({ action: 'amend', id: 2, price: '10.01' })).toBe(false)
  expect(gateway.dispatch({ action: 'amend', id: 2, price: '10' })).toBe(true)
  expect(gateway.dispatch({ action: 'all' })).toBe(false)
  const locked = gateway.current()
  expect(sellLock(locked.orders[0]).toFixed()).toEqual('60')
  expect(fundLocks(locked)[1].locked.toFixed()).toEqual('1005')
  expect(fundLocks(locked)[1].free?.toFixed()).toEqual('0')
  gateway.disconnect()
  expect(gateway.dispatch({ action: 'cancel' })).toBe(false)
  const log = storage.get('one')!
  storage.set('one', '[]')
  expect(gateway.reconnect()).toBe(false)
  storage.set('one', log)
  expect(gateway.reconnect()).toBe(true)
  expect(gateway.current()).not.toBe(locked)
  expect(gateway.current()).toEqual(locked)
  expect(gateway.dispatch({ action: 'cancel' })).toBe(true)
  gateway.disconnect()
  expect(gateway.reconnect()).toBe(true)
  const final = gateway.current()
  expect(final.fills).toHaveLength(1)
  expect(final.funds[0].cash?.toFixed()).toBe('394.6')
  expect(fundLocks(final)[1].free?.toFixed()).toEqual('1005')
  expect(sellLock(final.orders[0]).toFixed()).toEqual('0')
  expect(matchedTargets(final)[0].uncovered.toFixed()).toEqual('-60')
  expect(seed.confirmed).toBe(false)
  gateway.dispose()
  expect(storage.size).toBe(0)
})
