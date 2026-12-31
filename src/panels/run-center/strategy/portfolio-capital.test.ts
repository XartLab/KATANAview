// SPDX-License-Identifier: AGPL-3.0-only
import '../../../i18n/test-locale'
import { expect, it } from 'vite-plus/test'
import type { Account } from '@katanaview/ledger'
import type { ServerConnection } from '../../../connections/connect/connection-vault'
import {
  fundingBreakdown,
  remainingOrder,
  walletDifference,
  ledgerPnlRollup,
  connectionFor,
  engineWallet,
  enginePnlRollup,
  reportedPermissions,
} from './portfolio-capital'

const account: Account = {
  id: 'a',
  name: '同名',
  source: 'sim',
  currency: 'CNY',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: { provider: 'demo-broker', ref: 'demo-broker:123:demo' },
  archivedAt: null,
  createdAt: 0,
  rev: 0,
  deletedAt: null,
}
const row: ServerConnection = {
  id: 'off',
  active: false,
  connected: false,
  link: 'idle',
  uid: '123',
  stored: 'ok',
  warnings: [],
}
const connections = [
  { id: 'off', provider: 'demo-broker', env: 'demo' },
  { id: 'live', provider: 'demo-broker', env: 'live' },
  { id: 'on', provider: 'demo-broker', env: 'demo' },
  { id: 'other', provider: 'other', env: 'demo' },
] as const
const rows = connections.map(({ id }) => ({ ...row, id, connected: id !== 'off', active: id !== 'off' }))

it('同名、同 uid、不同场所或环境只取本账户活跃连接，不把旧快照的权限当成当前权限', () => {
  const match = connectionFor(account, connections, rows)
  expect(match?.connection.id).toBe('on')
  const cfg = { uid: '123', demo: true, permissions: ['read_only', 'read_only'] }
  expect(reportedPermissions(match, cfg, true)).toEqual(['read_only'])
  expect(reportedPermissions(match, { ...cfg, demo: false }, true)).toBeNull()
  expect(reportedPermissions(match, { ...cfg, uid: '124' }, true)).toBeNull()
  expect(reportedPermissions(match, cfg, false)).toBeNull()
  expect(connectionFor({ ...account, source: 'live' }, connections, rows)).toBeUndefined()
  expect(connectionFor({ ...account, archivedAt: 1 }, connections, rows)).toBeUndefined()
  expect(connectionFor(account, connections, rows.slice(-1))).toBeUndefined()
  expect(reportedPermissions(connectionFor(account, connections, rows.slice(0, 1)), cfg, true)).toBeNull()
})

it('引擎账户的原币余额按实际账户和环境隔离，同名不可回退', () => {
  const wallet = [{ currency: 'CNY', total: '123.5', free: '120', locked: '3.5' }]
  const engine = { ...account, external: { provider: 'engine', ref: 'engine:123:demo' } }
  const scope = {
    engine: 'e',
    env: 'demo' as const,
    account: { accountId: '123', pnl: [], unattributed: [], balances: wallet },
  }
  expect(engineWallet(engine, scope)).toEqual(wallet)
  expect(engineWallet(engine, undefined)).toBeUndefined()
  expect(engineWallet(account, scope)).toBeUndefined()
  expect(engineWallet(engine, { ...scope, env: 'live' })).toBeUndefined()
  expect(engineWallet({ ...engine, source: 'live' }, scope)).toBeUndefined()
  expect(engineWallet({ ...engine, external: { provider: 'engine', ref: 'engine:other:demo' } }, scope)).toBeUndefined()
})

it('按持仓同一估值快照核对策略、手动和未归属浮盈，错位和停止报价时不生成差额', () => {
  const leaf = {
    instrument: '600519.XSHG',
    currency: 'CNY',
    qty: '300',
    avgPrice: '80',
    mark: '81',
    openPnl: '300',
    stoppedAt: null,
  }
  const split = [
    { leaf: { ...leaf, qty: '200', openPnl: '200' }, assigned: true },
    { leaf: { ...leaf, qty: '100', openPnl: '100' }, assigned: false },
  ]
  const holding = {
    ref: leaf.instrument,
    qty: '300',
    avgPrice: '80',
    mark: '81',
    priceStoppedAt: null,
    unrealized: { amount: '300', currency: 'CNY' },
  }
  const margin = { currency: 'CNY', unrealized: '304', priceStoppedAt: null, holdings: [holding] }
  const [row] = ledgerPnlRollup([leaf], split, margin)
  expect([row.assigned, row.other, row.difference, row.gap].map((n) => n?.toFixed())).toEqual(['200', '100', '4', '0'])
  expect(ledgerPnlRollup([leaf], split)[0].difference).toBeNull()
  expect(ledgerPnlRollup([leaf], split, { ...margin, holdings: [{ ...holding, qty: '400' }] })[0].difference).toBeNull()
  expect(ledgerPnlRollup([leaf], split, { ...margin, priceStoppedAt: 1 })[0].difference).toBeNull()
  expect(ledgerPnlRollup([leaf], split, { ...margin, currency: 'USD' })[0].difference).toBeNull()
})

it('资金占用来自保证金分项，将可用调整与挂单预留分开；行情停止不报实时占用', () => {
  const cash = {
    balance: '1000',
    marginFunds: '790',
    crossMargin: '110',
    isolatedMargin: '70',
    reserved: '20',
    available: '580',
    fundsKnown: true,
    missingPrice: [],
    priceStoppedAt: null,
  }
  const row = fundingBreakdown(cash)
  expect([row.spot, row.used, row.adjustment].map((x) => x?.toFixed())).toEqual(['210', '200', '-10'])
  expect(fundingBreakdown({ ...cash, reserved: null }).used).toBeNull()
  expect(fundingBreakdown({ ...cash, priceStoppedAt: 1 }).used).toBeNull()
  expect(fundingBreakdown({ ...cash, missingPrice: ['AAA'] }).used).toBeNull()
  expect(walletDifference({ total: '150', free: '100', locked: '47' })?.toFixed()).toBe('3')
  expect(walletDifference({ total: '', free: '100', locked: '47' })).toBeNull()
})
it('挂单按剩余量和真实合约乘数核对，反向合约按面值，市价和未知品种不补名义金额', () => {
  const order = { qty: '10', filledQty: '3', type: 'limit' as const, price: '22' }
  const spec = { kind: 'linear' as const, contractSize: '0.1', quote: 'USDT' }
  expect(remainingOrder(order, spec).nominal?.toFixed()).toBe('15.4')
  expect(remainingOrder(order, { kind: 'inverse', contractSize: '100', quote: 'USD' }).nominal?.toFixed()).toBe('700')
  expect(remainingOrder({ ...order, type: 'market' }, spec).nominal).toBeNull()
  expect(remainingOrder(order).nominal).toBeNull()
  expect(remainingOrder({ ...order, filledQty: '11' }, spec).remaining).toBeNull()
})

it('仅用同一环境、引擎、账户和估值时刻的原币回报核对账户浮盈，不从台账补造值', () => {
  const owner = { ...account, external: { provider: 'engine', ref: 'engine:123:demo' } }
  const scope = {
    engine: 'SIM',
    env: 'demo' as const,
    account: {
      accountId: '123',
      pnl: [{ currency: 'CNY', unrealized: '268.5', priceTs: 100 }],
      unattributed: [{ currency: 'CNY', unrealized: '12.5', priceTs: 100 }],
    },
  }
  const source = {
    id: 's',
    account: '123',
    ledgerAccountId: 'a',
    engine: 'SIM',
    positions: [
      {
        strategyId: 's',
        instrumentId: '600000.XSHG',
        positionSide: 'LONG',
        quantity: '3',
        avgPxOpen: '10',
        realizedPnl: '0',
        unrealizedPnl: '256',
        tsOpened: 80,
        priceTs: 100,
      },
    ],
  }
  const [row] = enginePnlRollup(owner, scope, [source, { ...source, ledgerAccountId: 'b' }])
  expect([row.account, row.assigned, row.other, row.difference].map((n) => n?.toFixed())).toEqual([
    '268.5',
    '256',
    '12.5',
    '0',
  ])
  expect(enginePnlRollup(owner, { ...scope, env: 'live' }, [source])).toEqual([])
  expect(enginePnlRollup(owner, scope, [{ ...source, engine: 'other' }])[0].difference).toBeNull()
  expect(
    enginePnlRollup(owner, scope, [{ ...source, positions: [{ ...source.positions[0], priceTs: 101 }] }])[0].difference,
  ).toBeNull()
  expect(enginePnlRollup(owner, { ...scope, account: { ...scope.account, pnl: [] } }, [source])[0].account).toBeNull()
})
