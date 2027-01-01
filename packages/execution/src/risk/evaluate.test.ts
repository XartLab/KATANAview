// SPDX-License-Identifier: AGPL-3.0-only
import { why } from '@katanaview/ledger/testing'
import { describe, expect, it } from 'vite-plus/test'
import {
  type PositionRow,
  type Account,
  type InstrumentSpec,
  type Order,
  type AccountSnapshot,
  type BookLeaf,
  type Cashflow,
  utcClock,
  dec,
} from '@katanaview/ledger'
import {
  checkPretrade,
  evaluateAccount,
  increasesPosition,
  levelOf,
  restingSameSideQty,
  type EvalContext,
} from './evaluate.ts'
import type { Limit } from './types.ts'

// 使用度、三档、只许减仓的判定表、事前投影。期望值手算。

const DAY = Date.UTC(2026, 9, 1)
const account = { id: 'a', currency: 'USDT', name: 'A' } as Account
const PERP = {
  ref: 'P',
  kind: 'linear',
  base: 'P',
  quote: 'USDT',
  tickSize: '1',
  contractSize: '1',
  qtyStep: '0',
} as InstrumentSpec
const lim = (kind: Limit['kind'], value: string, action: Limit['action'] = 'reduceOnly'): Limit => ({
  kind,
  accountId: 'a',
  value,
  action,
  lossThreshold: kind === 'consecutiveLosses' ? '0' : null,
})
const leaf = (instrument: string, mv: string, inflight = '0'): BookLeaf =>
  ({ account: { id: 'a' }, instrument, mv, currency: 'USDT', held: true, inflight }) as BookLeaf
const pos = (instrument: string, qty: string): PositionRow =>
  ({ accountId: 'a', instrument, leg: 'net', qty, avgPrice: '100', lots: [], realizedPnl: [], fees: [] }) as PositionRow
const ctx = (extra: Partial<EvalContext> = {}): EvalContext => ({
  account,
  limits: [],
  rows: [],
  positions: [],
  orders: [],
  trades: [],
  leaves: [],
  specs: new Map([['P', PERP]]),
  lossPrices: new Map(),
  clock: utcClock,
  now: DAY + 5 * 3600_000,
  ...extra,
})

describe('levelOf：79.99% 正常 · 80% 接近 · 99.99% 接近 · 100% 越限', () => {
  it('边界', () => {
    expect([0, 0.7999, 0.8, 0.9999, 1, 1.5].map(levelOf)).toEqual(['ok', 'ok', 'near', 'near', 'breached', 'breached'])
  })
})

describe('evaluateAccount', () => {
  it('总名义敞口 1000 / 限额 1250 = 80% 接近；Top-1 600/1000 = 60%，限额 70% → 85.7% 接近', () => {
    const result = evaluateAccount(
      ctx({
        limits: [lim('grossExposure', '1250'), lim('topConcentration', '70')],
        leaves: [leaf('A', '600'), leaf('B', '-400')],
      }),
    )
    expect(result.statuses.map((s) => [s.limit.kind, s.current, s.level])).toEqual([
      ['grossExposure', '1000', 'near'],
      ['topConcentration', '60', 'near'],
    ])
    expect(result.statuses[0].usage).toBeCloseTo(0.8)
  })
  it('只有一个品种时集中度不适用，不显示 0', () => {
    const [status] = evaluateAccount(
      ctx({ limits: [lim('topConcentration', '50')], leaves: [leaf('A', '600')] }),
    ).statuses
    expect(status).toMatchObject({ applicable: false, current: null, usage: null, level: 'ok' })
    expect(why({ message: status.note ?? undefined })).toContain('不到两个品种')
  })
  it('盈利时日亏的使用度是 0，不出现负数', () => {
    const [status] = evaluateAccount(
      ctx({
        limits: [lim('dailyLoss', '100')],
        rows: [
          {
            accountId: 'a',
            closeId: 'c',
            key: 'k',
            closeTime: DAY + 3600_000,
            pnl: '40',
            pnlCurrency: 'USDT',
            fees: [],
            flags: [],
          } as never,
        ],
      }),
    ).statuses
    expect(status).toMatchObject({ current: '0', usage: 0, level: 'ok' })
  })
  it('只算这个账户的限额', () => {
    expect(evaluateAccount(ctx({ limits: [{ ...lim('dailyLoss', '1'), accountId: 'b' }] })).statuses).toEqual([])
  })
})

describe('increasesPosition：只许减仓的判定表', () => {
  const n = (v: string) => dec(v)
  const side = (s: 'buy' | 'sell', qty: string) => ({ side: s, qty: n(qty) })
  it('空仓上的单一律算开仓', () => {
    expect(increasesPosition(side('buy', '1'), n('0'), n('0'))).toBe(true)
    expect(increasesPosition(side('sell', '1'), n('0'), n('0'))).toBe(true)
  })
  it('同向加仓', () => {
    expect(increasesPosition(side('buy', '1'), n('10'), n('0'))).toBe(true)
    expect(increasesPosition(side('sell', '1'), n('-10'), n('0'))).toBe(true)
  })
  it('反向：数量小于、等于仓位是减仓，大于是既减又反向（整张算加仓）', () => {
    expect(increasesPosition(side('sell', '4'), n('10'), n('0'))).toBe(false)
    expect(increasesPosition(side('sell', '10'), n('10'), n('0'))).toBe(false)
    expect(increasesPosition(side('sell', '11'), n('10'), n('0'))).toBe(true)
    expect(increasesPosition(side('buy', '10'), n('-10'), n('0'))).toBe(false)
    expect(increasesPosition(side('buy', '11'), n('-10'), n('0'))).toBe(true)
  })
  it('已挂的同向减仓单占掉额度', () => {
    expect(increasesPosition(side('sell', '3'), n('10'), n('8'))).toBe(true)
    expect(increasesPosition(side('sell', '2'), n('10'), n('8'))).toBe(false)
  })
  it('restingSameSideQty：只数还在场上的、不是出场单的、同向的委托的剩余量', () => {
    const o = (
      id: string,
      side: 'buy' | 'sell',
      state: Order['state'],
      qty: string,
      filled = '0',
      comment = '',
    ): Order => ({ id, accountId: 'a', instrument: 'P', side, state, qty, filledQty: filled, comment }) as Order
    const orders = [
      o('1', 'sell', 'working', '5'),
      o('2', 'sell', 'partial', '4', '1'),
      o('3', 'sell', 'filled', '9', '9'),
      o('4', 'buy', 'working', '7'),
      o('5', 'sell', 'working', '6', '0', '保护单：止盈'),
    ]
    expect(restingSameSideQty(orders, 'a', 'P', 'sell').toFixed()).toBe('8')
    expect(restingSameSideQty(orders, 'a', 'P', 'sell', '1').toFixed()).toBe('3')
  })
})

describe('checkPretrade', () => {
  const intent = (side: 'buy' | 'sell', qty: string, price: string | null = '100') => ({
    instrument: 'P',
    side,
    qty: dec(qty),
    price,
    spec: PERP,
  })
  const run = (extra: Partial<EvalContext>, order: ReturnType<typeof intent>) => {
    const c = ctx(extra)
    return checkPretrade(c, order, evaluateAccount(c))
  }

  it('总名义敞口：仓位 8 张 @100 = 800，限额 1000；加 2 张 → 1000 放行，加 3 张 → 1100 拒', () => {
    const base = { limits: [lim('grossExposure', '1000')], positions: [pos('P', '8')], leaves: [leaf('P', '800')] }
    expect(run(base, intent('buy', '2'))).toEqual({ ok: true })
    const refused = run(base, intent('buy', '3'))
    expect(refused).toMatchObject({ ok: false })
    expect(!refused.ok && why(refused)).toContain('1100 USDT（估算）')
  })
  it('在途按最坏情况计入：仓位 0、在途买 8，再买 3 → 11 × 100 = 1100 拒', () => {
    expect(
      run({ limits: [lim('grossExposure', '1000')], leaves: [leaf('P', '0', '8')] }, intent('buy', '3')),
    ).toMatchObject({
      ok: false,
    })
  })
  it('已经超限时，减仓的单放行（卖 1 张）', () => {
    expect(
      run(
        { limits: [lim('grossExposure', '500')], positions: [pos('P', '8')], leaves: [leaf('P', '800')] },
        intent('sell', '1'),
      ),
    ).toEqual({ ok: true })
  })
  it('没有价格：拒并说明；「仅通知」的限额不拦', () => {
    const noPrice = run({ limits: [lim('grossExposure', '1000')] }, intent('buy', '1', null))
    expect(!noPrice.ok && why(noPrice)).toContain('没有最新价')
    expect(run({ limits: [lim('grossExposure', '1', 'notify')] }, intent('buy', '1'))).toEqual({ ok: true })
  })
  it('Top-1 集中度：A 400、B 600，限额 70%；再买 A 300 → A 700 / 1300 = 53.8% 放行；再买 P 6 张 → P 1200 / 1600 = 75% 拒', () => {
    const base = {
      limits: [lim('topConcentration', '70')],
      positions: [pos('P', '6')],
      leaves: [leaf('A', '400'), leaf('P', '600')],
    }
    expect(run(base, intent('buy', '3'))).toEqual({ ok: true })
    const refused = run(base, intent('buy', '6'))
    expect(!refused.ok && why(refused)).toContain('75%')
  })
  it('最大笔数：今天已有 2 笔，限额 2，第 3 笔拒；不会加仓的单不算', () => {
    const trades = [1, 2].map(
      (i) =>
        ({
          id: `t${i}`,
          accountId: 'a',
          instrument: 'Q',
          kind: 'fill',
          side: 'buy',
          qty: '1',
          price: '1',
          time: DAY + i * 1000,
          seq: i,
          orderId: `o${i}`,
        }) as never,
    )
    const base = { limits: [lim('maxTrades', '2')], trades }
    expect(run(base, intent('buy', '1'))).toMatchObject({ ok: false })
    expect(run({ ...base, positions: [pos('P', '5')] }, intent('sell', '2'))).toEqual({ ok: true })
  })
})

describe('evaluateAccount：以账户权益为准的日亏与日盈上限（#3755）', () => {
  const snap = (time: number, equity: string, reason: AccountSnapshot['reason'] = 'day_roll'): AccountSnapshot =>
    ({
      id: `s-${time}`,
      accountId: 'a',
      time,
      equity,
      wallet: equity,
      unrealized: '0',
      currency: 'USDT',
      source: 'derived',
      reason,
      batchId: 'b',
      origin: 'adapter:replay',
      rev: 1,
      deletedAt: null,
    }) as AccountSnapshot
  const flow = (time: number, kind: Cashflow['kind'], amount: string): Cashflow =>
    ({
      id: `f-${time}-${amount}`,
      accountId: 'a',
      time,
      kind,
      currency: 'USDT',
      amount,
      instrument: kind === 'funding' ? 'P' : null,
      note: '',
      batchId: 'b',
      origin: 'adapter:replay',
      rev: 1,
      deletedAt: null,
    }) as Cashflow
  const eq = (equity: string) => ({
    equity,
    currency: 'USDT',
    wallet: equity,
    unrealized: '0',
    source: 'derived' as const,
    at: DAY + 5 * 3600_000,
  })

  it('隔夜仓位今天再亏 100 触发日亏限额 80；转入 1000 不触发日盈上限', () => {
    const loss = evaluateAccount(
      ctx({
        limits: [lim('dailyLoss', '80')],
        snapshots: [snap(DAY, '9900')],
        currentEquity: eq('9800'),
      }),
    )
    expect(loss.pnl.total.toFixed()).toBe('-100')
    expect(loss.statuses[0]).toMatchObject({ current: '100', level: 'breached' })
    expect(loss.incomplete).toBe(false)

    const deposit = evaluateAccount(
      ctx({
        limits: [lim('dailyProfit', '500')],
        snapshots: [snap(DAY, '10000')],
        cashflows: [flow(DAY + 3600_000, 'deposit', '1000')],
        currentEquity: eq('11000'),
      }),
    )
    expect(deposit.pnl.total.toFixed()).toBe('0')
    expect(deposit.statuses[0]).toMatchObject({ current: '0', level: 'ok' })
  })

  it('资金费不抵亏损：亏 60 收 40 → 日亏 60；亏 60 付 40 → 日亏 100；付 40 收 30 → 日亏 40', () => {
    const run = (equity: string, cashflows: Cashflow[]) =>
      evaluateAccount(
        ctx({
          limits: [lim('dailyLoss', '50')],
          snapshots: [snap(DAY, '10000')],
          cashflows,
          currentEquity: eq(equity),
        }),
      )
    expect(run('9980', [flow(DAY + 3600_000, 'funding', '40')]).statuses[0]).toMatchObject({
      current: '60',
      level: 'breached',
    })
    expect(run('9900', [flow(DAY + 3600_000, 'funding', '-40')]).statuses[0]).toMatchObject({
      current: '100',
      level: 'breached',
    })
    expect(
      run('9990', [flow(DAY + 3600_000, 'funding', '-40'), flow(DAY + 2 * 3600_000, 'funding', '30')]).statuses[0],
    ).toMatchObject({ current: '40', level: 'near' })
  })
})
