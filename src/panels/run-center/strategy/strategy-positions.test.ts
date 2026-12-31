// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { EnginePosition, EngineView } from '@katanaview/market/wire/engine'
import { currentPositionAccount, reconcilePositionPnl, strategyPositionRows } from './strategy-positions'

const holding = (strategyId: string, overrides: Partial<EnginePosition> = {}): EnginePosition => ({
  instrumentId: '600000.XSHG',
  strategyId,
  positionSide: 'LONG',
  quantity: '200',
  avgPxOpen: '10.12',
  realizedPnl: '0',
  unrealizedPnl: '22.4',
  priceTs: 100,
  tsOpened: 90,
  ...overrides,
})
const source = (id: string, ...positions: EnginePosition[]) => ({
  id,
  account: 'shared',
  ledgerAccountId: 'A',
  engine: 'SIM1',
  positions,
})

it('同一账户持有同一只股票，按实例保留成本、数量和两种持仓盈亏', () => {
  const rows = strategyPositionRows([
    source('alpha', holding('alpha')),
    source('beta', holding('beta', { quantity: '100', avgPxOpen: '12', realizedPnl: '4', unrealizedPnl: '-8' })),
  ])
  expect(rows).toMatchObject([
    {
      strategy: 'alpha',
      quantity: '200',
      shares: true,
      cost: '10.12',
      currency: 'CNY',
      unrealized: '22.4',
      realized: '0',
    },
    { strategy: 'beta', quantity: '100', shares: true, cost: '12', currency: 'CNY', unrealized: '-8', realized: '4' },
  ])
})

it('同品种旧引擎只给合计，不能把同一份浮盈写给两个实例', () => {
  const legacy = (id: string) => {
    const { priceTs: _, ...position } = holding(id)
    return source(id, position)
  }
  const rows = strategyPositionRows([legacy('alpha'), legacy('beta')])
  expect(rows).toHaveLength(2)
  expect(rows.every((row) => row.aggregateOnly && row.unrealized === null && row.realized === '0')).toBe(true)
})

it('读取目录和已格式化数量，不再乘一次合约乘数，空头方向独立保留', () => {
  const ref = 'BTCUSDT-PERP.TEST'
  const item = { ref, category: 'crypto', product: 'perp', base: 'BTC', quote: 'USDT' } as const
  const size = { text: '0.1 BTC', hint: '1 张' }
  const [row] = strategyPositionRows(
    [
      {
        ...source('alpha', holding('alpha', { instrumentId: ref, quantity: '0.1', positionSide: 'SHORT' })),
        positionSizes: new Map([[ref + '|SHORT', size]]),
      },
    ],
    new Map([[ref, item]]),
  )
  expect(row).toMatchObject({ size, side: 'SHORT', quote: 'USDT', currency: 'USDT', quantity: '0.1' })
})

it('反向合约价格计价与盈亏结算分开，未知品种不猜币种，过滤空仓和归属不符的行', () => {
  const rows = strategyPositionRows([
    source(
      'alpha',
      holding('alpha', { instrumentId: 'BTC-USD-SWAP.OKX' }),
      holding('alpha', { instrumentId: 'UNKNOWN', avgPxOpen: null, unrealizedPnl: null, realizedPnl: null }),
      holding('alpha', { quantity: '0.000' }),
      holding('alpha', { positionSide: 'FLAT' }),
      holding('external'),
    ),
  ])
  expect(rows).toHaveLength(2)
  expect(rows.find((row) => row.instrument === 'BTC-USD-SWAP.OKX')).toMatchObject({ quote: 'USD', currency: 'BTC' })
  expect(rows.find((row) => row.instrument === 'UNKNOWN')).toMatchObject({
    currency: null,
    cost: null,
    unrealized: null,
    realized: null,
  })
})

const mark = (currency: string, unrealized: string | null, priceTs: number | null = 100) => ({
  currency,
  unrealized,
  priceTs,
})
const account = {
  accountId: 'shared',
  pnl: [mark('CNY', '14.5'), mark('BTC', '-0.00000002')],
  unattributed: [mark('CNY', '0.1'), mark('BTC', '0.00000001')],
}
const snapshot = { engine: 'SIM1', account }
const held = strategyPositionRows([
  source('alpha', holding('alpha')),
  source('beta', holding('beta', { unrealizedPnl: '-8' })),
  source('inverse', holding('inverse', { instrumentId: 'BTC-USD-SWAP.OKX', unrealizedPnl: '-0.00000004' })),
])

it('同一快照按账户和结算币核对持仓浮盈，排除其他账户、其他引擎和已实现盈亏', () => {
  const others = strategyPositionRows([
    { ...source('other', holding('other')), account: 'other' },
    { ...source('remote', holding('remote')), engine: 'SIM2' },
  ])
  const rows = reconcilePositionPnl(snapshot, [...held, ...others])
  expect(rows).toMatchObject([
    {
      currency: 'CNY',
      account: '14.5',
      assigned: '14.4',
      unattributed: '0.1',
      difference: '0',
      priceTs: 100,
      issue: null,
    },
    {
      currency: 'BTC',
      account: '-0.00000002',
      assigned: '-0.00000004',
      unattributed: '0.00000001',
      difference: '0.00000001',
    },
  ])
  expect(reconcilePositionPnl(snapshot, others)[0]).toMatchObject({ assigned: null, difference: null })
  expect(reconcilePositionPnl({ ...snapshot, account: { ...account, accountId: null } }, held)[0]).toMatchObject({
    assigned: null,
    difference: null,
    issue: 'account',
  })
})

it('明确报零才作为零核算，缺报、缺价、币种重复和未知结算币都不推算差额', () => {
  const rows = strategyPositionRows([source('alpha', holding('alpha', { unrealizedPnl: '0', realizedPnl: '500' }))])
  const zero = mark('CNY', '0')
  const check = (patch: Partial<typeof account>) =>
    reconcilePositionPnl({ ...snapshot, account: { ...account, ...patch } }, rows)[0]
  expect(check({ pnl: [zero], unattributed: [zero] })).toMatchObject({ assigned: '0', difference: '0' })
  expect(check({ pnl: [] })).toMatchObject({ account: null, difference: null, issue: 'total' })
  expect(check({ unattributed: [] })).toMatchObject({ unattributed: null, difference: null, issue: 'unattributed' })
  expect(check({ pnl: [zero, zero] })).toMatchObject({ account: null, difference: null, issue: 'duplicate' })
  expect(check({ unattributed: [mark('CNY', null)] })).toMatchObject({
    unattributed: null,
    difference: null,
    issue: 'price',
  })
  const unknown = strategyPositionRows([source('other', holding('other', { instrumentId: 'UNKNOWN' }))])
  expect(reconcilePositionPnl(snapshot, [...held, ...unknown])[0]).toMatchObject({
    difference: null,
    issue: 'currency',
  })
  const { priceTs: _, ...oldPosition } = holding('alpha')
  const legacy = strategyPositionRows([source('alpha', oldPosition)])
  expect(reconcilePositionPnl(snapshot, legacy)[0]).toMatchObject({ assigned: null, difference: null, issue: 'time' })
})

it('合计报的是最旧价时刻，仍逐条检查持仓与未归属的估值时间，错一毫秒也不硬减', () => {
  const mixed = strategyPositionRows([
    source('alpha', holding('alpha')),
    source('beta', holding('beta', { priceTs: 101 })),
  ])
  expect(reconcilePositionPnl(snapshot, mixed)[0]).toMatchObject({ assigned: null, difference: null, issue: 'mixed' })
  const later = { ...snapshot, account: { ...account, unattributed: [mark('CNY', '0.1', 101)] } }
  expect(reconcilePositionPnl(later, held)[0]).toMatchObject({
    account: '14.5',
    assigned: '14.4',
    unattributed: '0.1',
    difference: null,
    issue: 'mixed',
    priceTs: 100,
    assignedTs: 100,
    unattributedTs: 101,
  })
  const missing = { ...snapshot, account: { ...account, pnl: [mark('CNY', '14.5', null)] } }
  expect(reconcilePositionPnl(missing, held)[0]).toMatchObject({ difference: null, issue: 'time' })
})

it('断线、协议异常、心跳超时和重连首帧前不沿用旧的账户浮盈', () => {
  const view: EngineView = {
    link: 'connected',
    url: 'sim',
    records: {},
    receivedAt: 100,
    snapshot: {
      engine: { node: 'node', exec: 'sandbox', venue: 'SIM', state: 'running', halted: null, ts: 100 },
      account: { ...account, balances: [] },
      instances: [],
      positions: [],
      orders: [],
      fills: [],
      strategies: [],
      catalog: [],
      instruments: [],
      fillsTotal: null,
      fillsTruncated: false,
      interventions: null,
    },
  }
  expect(currentPositionAccount(view, 100)?.account).toBe(view.snapshot!.account)
  expect(currentPositionAccount(view, 3101)).toBeUndefined()
  expect(currentPositionAccount({ ...view, link: 'connecting' }, 101)).toBeUndefined()
  expect(currentPositionAccount({ ...view, protocolMismatch: { engine: 1, required: 2 } }, 101)).toBeUndefined()
  expect(currentPositionAccount({ ...view, snapshot: null }, 101)).toBeUndefined()
  expect(reconcilePositionPnl(currentPositionAccount(null, 101), held)).toEqual([])
})
