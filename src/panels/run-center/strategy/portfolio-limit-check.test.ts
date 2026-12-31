// SPDX-License-Identifier: AGPL-3.0-only
import '../../../i18n/test-locale'
import { expect, it } from 'vite-plus/test'
import { dec, type Account } from '@katanaview/ledger'
import type { AccountRiskView } from '../../../execution/risk'
import {
  accountProjections,
  instanceProjections,
  instrumentScope,
  projectLimit,
  sameStrategyPositions,
  routeEligibility,
  transferPreview,
  transferTrial,
  transferCandidates,
  transferSources,
} from './portfolio-limit-check'

const account: Account = {
  id: 'a',
  name: '同名',
  source: 'sim',
  currency: 'CNY',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt: null,
  createdAt: 0,
  rev: 0,
  deletedAt: null,
}
const paper = (market: 'ashare' | 'crypto'): Account => ({
  ...account,
  source: 'paper',
  paper: {
    market,
    initialCash: '10000',
    commissionRate: '0',
    commissionMin: '0',
    stampRate: '0',
    transferRate: '0',
    resets: 0,
    lastResetAt: null,
  },
})
const stock = '600519.XSHG'
const swap = 'BTCUSDT-PERP.OKX'
const change = { currency: 'CNY', notional: '10', loss: '20' }
const risk: AccountRiskView = {
  accountId: 'a',
  enforced: true,
  pending: [],
  history: [],
  lock: null,
  status: 'ok',
  limits: [
    { accountId: 'a', kind: 'grossExposure', value: '100', action: 'reduceOnly', lossThreshold: null },
    { accountId: 'a', kind: 'dailyLoss', value: '15', action: 'lock', lossThreshold: null },
  ],
  evaluation: {
    incomplete: false,
    today: { pnl: '5', tradeCount: 0, missingPrices: 0, otherCurrency: 0 },
    statuses: [],
  },
}
risk.evaluation.statuses = risk.limits.map((limit, i) => ({
  limit,
  applicable: true,
  current: i ? '0' : '90',
  level: i ? 'ok' : 'near',
  usage: i ? 0 : 0.9,
  note: null,
}))

it('同名模拟账户按账户和交易市场分别匹配，沪深北的非股票与加密品种不串用', () => {
  const instances = [
    { ledgerAccountId: 'a', symbols: [stock] },
    { ledgerAccountId: 'b', symbols: [stock] },
    { ledgerAccountId: 'a', symbols: ['BTC-USDT-SWAP.OKX'] },
  ]
  expect(instrumentScope(account, instances, stock, 'stocks').selected).toEqual([instances[0]])
  expect(instrumentScope(account, instances, swap, 'crypto').selected).toEqual([instances[2]])
  expect(instrumentScope(account, instances, 'BTC-USDT-SWAP', 'crypto').selected).toEqual([])
  expect(instrumentScope(account, instances, 'BTCUSDT-PERP.BINANCE', 'crypto').selected).toEqual([])
  expect(instrumentScope(paper('ashare'), instances, stock, 'stocks').paperMatch).toBe(true)
  expect(instrumentScope(paper('ashare'), instances, stock, 'indices').paperMatch).toBe(false)
  expect(instrumentScope(paper('crypto'), instances, stock, 'stocks').paperMatch).toBe(false)
  expect(instrumentScope(paper('crypto'), instances, swap, 'crypto').paperMatch).toBe(true)
  expect(instrumentScope(paper('crypto'), instances, swap, null).paperMatch).toBeNull()
  expect(instrumentScope({ ...account, source: 'live' }, instances, stock, 'stocks').linked).toEqual([])
  expect(instrumentScope({ ...account, archivedAt: 42 }, instances, stock, 'stocks').linked).toEqual([])
})

it('临界点保留原币十进制精度，负数、无效值与未报告上限不作结论', () => {
  expect(projectLimit('99.99', '0.009999999999999999', '100')?.state).toBe('under')
  expect(projectLimit('99.99', '0.01', '100')?.state).toBe('at')
  expect(projectLimit('99.99', '0.010000000000000001', '100')?.remaining.toFixed()).toBe('-0.000000000000000001')
  expect(projectLimit('0', '-1', '100')).toBeNull()
  expect(projectLimit('2', '', '100')).toBeNull()
  expect(projectLimit('0', '10', null)).toBeNull()
})

it('账户日亏先抵扣当日盈利，持仓增量与日亏增量独立跨线，只读取匹配账户的风控数', () => {
  const rows = accountProjections(account, risk, change)
  expect(rows.map((r) => r.result?.state)).toEqual(['at', 'at'])
  expect(accountProjections(account, risk, { ...change, loss: '3' })[1].result?.after.toFixed()).toBe('0')
  expect(accountProjections(account, risk, { ...change, loss: '20.01' })[1].result?.state).toBe('over')
  expect(accountProjections(account, risk, { ...change, notional: '9' })[0].result?.state).toBe('under')
  expect(accountProjections({ ...account, id: 'b' }, risk, change)).toEqual([])
  expect(accountProjections({ ...account, source: 'live' }, risk, change)).toEqual([])
  expect(accountProjections(account, risk, { ...change, currency: 'USDT' }).every((r) => !r.result)).toBe(true)
  expect(
    accountProjections(account, { ...risk, evaluation: { ...risk.evaluation, incomplete: true } }, change).every(
      (r) => !r.result,
    ),
  ).toBe(true)
  expect(accountProjections(account, { ...risk, status: 'unreadable' }, change)).toEqual([])
})

it('策略单笔、持仓和回撤分别核对，未归属持仓和过期回撤不显示假余量', () => {
  const instance = {
    limits: { maxNotional: '10', maxPositionNotional: '100', drawdownStop: '50' },
    drawdownLine: { currency: 'CNY', used: '31', stop: '50', remaining: '19' },
    drawdownGap: { text: '', usedPct: 62, hot: false },
  }
  const result = instanceProjections(instance, change, 'CNY', dec('80'))
  expect(result.order?.state).toBe('at')
  expect(result.position?.remaining.toFixed()).toBe('10')
  expect(result.drawdown?.state).toBe('over')
  expect(
    instanceProjections({ ...instance, drawdownGap: { ...instance.drawdownGap, usedPct: null } }, change, 'CNY', null),
  ).toMatchObject({ order: { state: 'at' }, position: null, drawdown: null })
  expect(instanceProjections(instance, { ...change, currency: 'USD' }, 'CNY', dec('90'))).toEqual({
    order: null,
    position: null,
    drawdown: null,
  })
})

it('同一合约先核对多空两腿与数量，不把未换算原生张数或同名异所合约当作本策略仓位', () => {
  const ledger = [
    { instrument: swap, qty: '2' },
    { instrument: swap, qty: '-2' },
  ]
  const positions = ['LONG', 'SHORT'].map((positionSide) => ({
    instrumentId: 'BTC-USDT-SWAP.OKX',
    positionSide,
    quantity: '2',
  }))
  expect(sameStrategyPositions(ledger, positions)).toBe(true)
  expect(sameStrategyPositions(ledger, [])).toBe(false)
  expect(sameStrategyPositions(ledger, positions, [swap])).toBe(false)
  expect(
    sameStrategyPositions(
      ledger,
      positions.map((p) => ({ ...p, quantity: '1' })),
    ),
  ).toBe(false)
  expect(
    sameStrategyPositions(
      ledger,
      positions.map((p) => ({ ...p, instrumentId: 'BTCUSDT-PERP.BINANCE' })),
    ),
  ).toBe(false)
})

const transferPaper = paper('ashare')
const margin = {
  accountId: 'a',
  currency: 'CNY',
  fundsKnown: true,
  spotAvailable: '25.3',
  reserved: '4.7',
  missingPrice: [],
  priceStoppedAt: null,
  reached: false,
}
const transferEngine = { ...account, id: 'b', external: { provider: 'engine', ref: 'engine:123:demo' } }
const frame = {
  engine: 'SIM',
  env: 'demo' as const,
  account: {
    accountId: '123',
    pnl: [],
    unattributed: [],
    balances: [{ currency: 'CNY', total: '100', free: '80', locked: '20' }],
  },
}
const [sender, receiver] = transferSources([transferPaper, transferEngine], new Map([['a', margin]]), frame)

it('同币调拨在途只冻结转出款、到账只入一次，试算取现金与剩余限额的较小值且不写回快照', () => {
  const preview = transferPreview(sender, receiver, '20.3', new Map([['a', risk]]))
  expect(preview.reason).toBeNull()
  if (preview.reason !== null) return
  expect(
    preview.steps.map((s) => [
      s.phase,
      s.balance.available.toFixed(),
      s.balance.frozen?.toFixed(),
      s.capacity?.toFixed(),
    ]),
  ).toEqual([
    ['before', '25.3', '4.7', '10'],
    ['before', '80', '20', '80'],
    ['pending', '5', '25', '5'],
    ['pending', '80', '20', '80'],
    ['settled', '5', '4.7', '5'],
    ['settled', '100.3', '20', '100.3'],
  ])
  expect(sender.balance?.available.toFixed()).toBe('25.3')
  expect(receiver.balance?.available.toFixed()).toBe('80')
  expect(transferPreview(sender, receiver, '25.3', new Map()).reason).toBeNull()
  expect(transferPreview(sender, receiver, '25.31', new Map()).reason).toBe('short')
})

it('拒绝同户、跨币、实盘、未报和过期余额，不以初始现金或资产总额补可用', () => {
  const check = (b: typeof receiver) => transferPreview(sender, b, '1', new Map()).reason
  expect(check(sender)).toBe('scope')
  expect(check({ ...receiver, currency: 'USD' })).toBe('scope')
  expect(check({ ...receiver, account: { ...receiver.account, source: 'live' } })).toBe('scope')
  expect(check({ ...receiver, balance: null })).toBe('unreported')
  expect(
    transferSources([transferPaper], new Map([['a', { ...margin, priceStoppedAt: 1 }]]), frame)[0].balance,
  ).toBeNull()
  expect(transferSources([transferPaper], new Map(), frame)[0].balance).toBeNull()
  expect(transferSources([transferEngine], new Map(), { ...frame, env: 'live' })[0].balance).toBeNull()
  expect(
    transferSources([transferEngine], new Map(), {
      ...frame,
      account: { ...frame.account, balances: [{ ...frame.account.balances[0], total: '120' }] },
    })[0].balance,
  ).toBeNull()
})

it('模拟路由逐户核对市场、通道、风控状态和现金额度，额度相等不报越限', () => {
  expect(routeEligibility(sender, true, true, risk, '10')).toBe('candidate')
  expect(routeEligibility(sender, true, true, risk, '10.001')).toBe('limit')
  expect(routeEligibility(sender, true, true, risk, '26')).toBe('short')
  expect(routeEligibility(sender, true, false, risk, '1')).toBe('gate')
  expect(routeEligibility(sender, false, true, risk, '1')).toBe('outside')
  expect(routeEligibility(sender, null, true, risk, '1')).toBe('unknown')
  expect(routeEligibility(receiver, true, true, risk, '1')).toBe('risk')
  expect(routeEligibility(undefined, true, true, risk, '1')).toBe('funds')
})

it('调拨按阶段改变原币现金和路由缺口，入账不抵消策略回撤、不提高名义上限', () => {
  const target = {
    ...sender,
    account: { ...sender.account, id: 'c' },
    balance: { available: dec('2'), frozen: dec('0') },
  }
  const other = { ...risk, accountId: 'c', limits: [], evaluation: { ...risk.evaluation, statuses: [] } }
  const risks = new Map([
    ['a', risk],
    ['c', other],
  ])
  const preview = transferPreview(sender, target, '20.3', risks)
  if (preview.reason !== null) throw new Error(preview.reason)
  const proposal = { ...change, loss: '2' }
  const limits = { maxNotional: '10', maxPositionNotional: '50', drawdownStop: '15' }
  const check = {
    limits,
    order: projectLimit('0', '10', '10'),
    position: projectLimit('40', '10', '50'),
    drawdown: projectLimit('10', '2', '15'),
  }
  const context = { match: true, gate: true, checks: [check] }
  const scenarios = preview.steps.map((s) => transferTrial(s, proposal, { ...context, risk: risks.get(s.account.id) }))
  expect(scenarios.map((s) => [s?.route, s?.cash?.toFixed(), s?.gap?.toFixed()])).toEqual([
    ['candidate', '10', '0'],
    ['short', '2', '8'],
    ['short', '5', '5'],
    ['short', '2', '8'],
    ['short', '5', '5'],
    ['candidate', '22.3', '0'],
  ])
  expect(scenarios.every((s) => s?.drawdown?.eq(3) && s.notional?.eq(10))).toBe(true)
  expect(transferTrial(target, { ...proposal, currency: 'USD' }, { ...context, risk: other })).toBeNull()
})

it('到账解不了通道锁、市场范围、账户风控、策略仓位和回撤限制，原始报价不被降额', () => {
  const target = {
    ...sender,
    account: { ...sender.account, id: 'b' },
    balance: { available: dec('0'), frozen: dec('0') },
  }
  const preview = transferPreview(sender, target, '18', new Map())
  if (preview.reason !== null) throw new Error(preview.reason)
  const settled = preview.steps[5]
  const linked = { ...risk, accountId: 'b', limits: [], evaluation: { ...risk.evaluation, statuses: [] } }
  const proposal = { ...change, loss: '2' }
  const context = { match: true, gate: true, risk: linked, checks: [] }
  expect(transferTrial(settled, proposal, { ...context, gate: false })?.route).toBe('gate')
  expect(transferTrial(settled, proposal, { ...context, match: false })?.route).toBe('outside')
  expect(transferTrial(settled, proposal, { ...context, risk: { ...linked, enforced: false } })?.route).toBe('risk')
  expect(transferTrial(settled, proposal, { ...context, risk: { ...linked, status: 'unreadable' } })?.route).toBe(
    'risk',
  )
  const checks = {
    limits: { maxNotional: '10', maxPositionNotional: '50', drawdownStop: '15' },
    order: projectLimit('0', '10', '10'),
    position: projectLimit('41', '10', '50'),
    drawdown: projectLimit('10', '2', '15'),
  }
  expect(transferTrial(settled, proposal, { ...context, checks: [checks] })?.route).toBe('strategy')
  expect(
    transferTrial(settled, proposal, {
      ...context,
      checks: [{ ...checks, position: projectLimit('40', '10', '50'), drawdown: projectLimit('13', '2', '15') }],
    })?.route,
  ).toBe('drawdown')
  expect(transferTrial(settled, proposal, { ...context, checks: [{ ...checks, drawdown: null }] })?.route).toBe('risk')
  expect(transferTrial(sender, change, { ...context, risk })?.route).toBe('risk')
})

it('未映射、实盘绑定及重复映射的余额均不能成为调拨选项', () => {
  const unmapped = { ...receiver, account: { ...account, id: 'unmapped' } }
  const wrongEnv = {
    ...receiver,
    account: { ...receiver.account, id: 'wrong-env', external: { provider: 'engine', ref: 'engine:123:live' } },
  }
  const duplicate = { ...receiver, account: { ...receiver.account, id: 'other-copy' } }
  expect(transferCandidates([sender, receiver, unmapped, wrongEnv])).toEqual([sender, receiver])
  expect(transferCandidates([sender, receiver, duplicate])).toEqual([sender])
  expect(transferPreview(sender, unmapped, '1', new Map()).reason).toBe('scope')
  expect(transferPreview(sender, wrongEnv, '1', new Map()).reason).toBe('scope')
})
