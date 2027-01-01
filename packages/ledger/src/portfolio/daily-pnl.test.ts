// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  computeDailyPnl,
  dayWindow,
  venueReportedEquity,
  D,
  dec,
  type Dec,
  ZERO,
  pairFills,
  pnlCurrency,
  resultOf,
  unrealizedPnl,
  utcClock,
  type Account,
  type AccountSnapshot,
  type Cashflow,
  type InstrumentSpec,
  type JournalRow,
  type PositionRow,
} from '../index.ts'

const DAY = Date.UTC(2026, 9, 1)
const H = 3600_000
const M = 60_000
const window = dayWindow(utcClock, DAY + 5 * H)

const account = (extra: Partial<Account> = {}): Account =>
  ({ id: 'a', name: 'A', currency: 'USDT', source: 'paper', ...extra }) as Account

const PERP: InstrumentSpec = {
  ref: 'P',
  kind: 'linear',
  base: 'P',
  quote: 'USDT',
  tickSize: '1',
  contractSize: '1',
  qtyStep: '0',
} as InstrumentSpec
const USDC_PERP: InstrumentSpec = {
  ref: 'P_USDC',
  kind: 'linear',
  base: 'BTC',
  quote: 'USDC',
  tickSize: '1',
  contractSize: '1',
  qtyStep: '0',
} as InstrumentSpec
const BNB_INV: InstrumentSpec = {
  ref: 'BNB_INV',
  kind: 'inverse',
  base: 'BNB',
  quote: 'USD',
  tickSize: '1',
  contractSize: '100',
  qtyStep: '0',
} as InstrumentSpec
const specs = new Map([
  ['P', PERP],
  ['P_USDC', USDC_PERP],
  ['BNB_INV', BNB_INV],
])

const snap = (
  time: number,
  equity: string,
  reason: AccountSnapshot['reason'] = 'day_roll',
  currency = 'USDT',
  extra: Partial<AccountSnapshot> = {},
): AccountSnapshot =>
  ({
    id: `s-${time}-${equity}`,
    accountId: 'a',
    time,
    equity,
    wallet: equity,
    unrealized: '0',
    currency,
    source: 'derived',
    reason,
    batchId: 'b1',
    origin: 'adapter:replay',
    rev: 1,
    deletedAt: null,
    ...extra,
  }) as AccountSnapshot

const flow = (
  time: number,
  kind: Cashflow['kind'],
  amount: string,
  currency = 'USDT',
  extra: Partial<Cashflow> = {},
): Cashflow =>
  ({
    id: `c-${time}-${kind}-${amount}`,
    accountId: 'a',
    time,
    kind,
    currency,
    amount,
    instrument: kind === 'funding' ? 'P' : null,
    note: '',
    batchId: 'b1',
    origin: 'adapter:replay',
    rev: 1,
    deletedAt: null,
    ...extra,
  }) as Cashflow

const reading = (equity: string, currency = 'USDT', at = DAY + 5 * H) => ({
  equity,
  currency,
  wallet: null,
  unrealized: null,
  source: 'exchange' as const,
  at,
})

const row = (closeId: string, pnl: string, hours: number, extra: Partial<JournalRow> = {}): JournalRow =>
  ({
    key: `${closeId}-${pnl}`,
    accountId: 'a',
    instrument: 'P',
    closeId,
    openTime: DAY + Math.max(M, hours * H - 10 * M),
    closeTime: DAY + hours * H,
    pnl,
    pnlCurrency: 'USDT',
    fees: [],
    flags: [],
    ...extra,
  }) as JournalRow

const pos = (lots: PositionRow['lots'], qty = '10'): PositionRow =>
  ({
    accountId: 'a',
    instrument: 'P',
    leg: 'net',
    qty,
    avgPrice: '100',
    lots,
    realizedPnl: [],
    fees: [],
  }) as PositionRow

describe('computeDailyPnl：以账户权益为准的唯一今日盈亏与日亏限额算法（#3755）', () => {
  it('隔夜仓位今天再亏 100：今日盈亏是 -100，日亏限额算 100', () => {
    const overnight = { id: 't0', direction: 'long' as const, qty: '10', price: '100', time: DAY - 6 * H }
    const result = computeDailyPnl({
      account: account(),
      currentEquity: reading('9800'),
      snapshots: [snap(DAY, '9900', 'day_roll')],
      cashflows: [],
      rows: [],
      positions: [pos([overnight], '10')],
      specs,
      prices: new Map([['P', '80']]),
      window,
    })
    expect(result.basis).toBe('equity')
    expect(result.baselineFromMidnight).toBe(true)
    expect(result.baselineTime).toBe(DAY)
    expect(result.total.toFixed()).toBe('-100')
    expect(result.dailyLoss.toFixed()).toBe('100')
    expect(result.dailyProfit.toFixed()).toBe('0')
    expect(result.missing).toEqual([])
  })

  it('资金费规则（#3650）：亏 60 收 40 算日亏 60；亏 60 付 40 算日亏 100；付 40 收 30 算日亏 40', () => {
    const base = [snap(DAY, '10000', 'day_roll')]
    // 1. 亏 60 收 40 → 权益 9980，今日盈亏 -20，日亏限额 60（收到的不抵亏损）
    const r1 = computeDailyPnl({
      account: account(),
      currentEquity: reading('9980'),
      snapshots: base,
      cashflows: [flow(DAY + H, 'funding', '40')],
      rows: [row('c1', '-60', 2)],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(r1.total.toFixed()).toBe('-20')
    expect(r1.fundingReceived.toFixed()).toBe('40')
    expect(r1.fundingPaid.toFixed()).toBe('0')
    expect(r1.dailyLoss.toFixed()).toBe('60')

    // 2. 亏 60 付 40 → 权益 9900，今日盈亏 -100，日亏限额 100
    const r2 = computeDailyPnl({
      account: account(),
      currentEquity: reading('9900'),
      snapshots: base,
      cashflows: [flow(DAY + H, 'funding', '-40')],
      rows: [row('c2', '-60', 2)],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(r2.total.toFixed()).toBe('-100')
    expect(r2.fundingReceived.toFixed()).toBe('0')
    expect(r2.fundingPaid.toFixed()).toBe('40')
    expect(r2.dailyLoss.toFixed()).toBe('100')

    // 3. 付 40 收 30 → 权益 9990，今日盈亏 -10（收付相抵），日亏限额 40（逐笔分开看，不先相抵）
    const r3 = computeDailyPnl({
      account: account(),
      currentEquity: reading('9990'),
      snapshots: base,
      cashflows: [flow(DAY + H, 'funding', '-40'), flow(DAY + 2 * H, 'funding', '30')],
      rows: [],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(r3.total.toFixed()).toBe('-10')
    expect(r3.funding.toFixed()).toBe('-10')
    expect(r3.fundingPaid.toFixed()).toBe('40')
    expect(r3.fundingReceived.toFixed()).toBe('30')
    expect(r3.dailyLoss.toFixed()).toBe('40')
  })

  it('转入 1000 不算盈利，转出 1000 不算亏损；与起点同时刻的开户入金不重复扣减', () => {
    const base = [snap(DAY, '10000', 'day_roll')]
    const deposit = computeDailyPnl({
      account: account(),
      currentEquity: reading('11000'),
      snapshots: base,
      cashflows: [flow(DAY, 'deposit', '10000'), flow(DAY + H, 'deposit', '1000')],
      rows: [],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(deposit.netTransfer.toFixed()).toBe('1000')
    expect(deposit.total.toFixed()).toBe('0')
    expect(deposit.dailyProfit.toFixed()).toBe('0')

    const withdraw = computeDailyPnl({
      account: account(),
      currentEquity: reading('9000'),
      snapshots: base,
      cashflows: [flow(DAY + H, 'withdraw', '-1000')],
      rows: [],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(withdraw.netTransfer.toFixed()).toBe('-1000')
    expect(withdraw.total.toFixed()).toBe('0')
    expect(withdraw.dailyLoss.toFixed()).toBe('0')
  })

  it('其他币种盈亏随交易所折算权益自然算入；venueReportedEquity 优先读折美元总权益', () => {
    const okx = account({
      source: 'live',
      currency: 'USDT',
      venue: {
        link: 'connected',
        linkAt: DAY + H,
        baselined: true,
        hedge: false,
        mismatch: [],
        fundingCheckedTo: DAY + 2 * H,
        transferCheckedTo: DAY + 2 * H,
        balances: {
          at: DAY + 2 * H,
          equityUsd: '9850',
          items: [
            {
              ccy: 'BTC',
              equity: '0.0985',
              equityUsd: '9850',
              cash: '0.0985',
              available: '0.0985',
              frozen: '0',
            },
          ],
        },
      },
    })
    const current = venueReportedEquity(okx)
    expect(current).toMatchObject({ equity: '9850', currency: 'USD', source: 'exchange' })
    const result = computeDailyPnl({
      account: okx,
      currentEquity: current,
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows: [row('c-btc', '-0.0015', 2, { pnlCurrency: 'BTC' })],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(result.basis).toBe('equity')
    expect(result.currency).toBe('USDT')
    expect(result.total.toFixed()).toBe('-150')
    expect(result.dailyLoss.toFixed()).toBe('150')
  })

  it('当天 0 点离线：用今天最早一条快照做起点，并标记 baselineFromMidnight = false', () => {
    const start = DAY + 8 * H + 30 * M
    const result = computeDailyPnl({
      account: account(),
      currentEquity: reading('9920', 'USDT', DAY + 10 * H),
      snapshots: [snap(start, '10000', 'timer')],
      cashflows: [],
      rows: [],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(result.basis).toBe('fallback')
    expect(result.missing).toContain('lateBaseline')
    expect(result.baselineTime).toBe(start)
    expect(result.baselineFromMidnight).toBe(false)
    expect(result.total.toFixed()).toBe('-80')
    expect(result.dailyLoss.toFixed()).toBe('80')
  })

  it('权益拿不到时退回分项重算，与部分权益差对比取亏得多的那个，并标清缺了什么，不当 0', () => {
    const todayLot = { id: 't1', direction: 'long' as const, qty: '10', price: '100', time: DAY + H }
    // 部分快照显示亏了 150，分项只算到 -60 → 取更严的 -150
    const partialWorse = computeDailyPnl({
      account: account(),
      currentEquity: null,
      snapshots: [snap(DAY, '10000', 'day_roll'), snap(DAY + 2 * H, '9850', 'timer')],
      cashflows: [],
      rows: [],
      positions: [pos([todayLot], '10')],
      specs,
      prices: new Map([['P', '94']]),
      window,
    })
    expect(partialWorse.basis).toBe('fallback')
    expect(partialWorse.missing).toContain('noEquity')
    expect(partialWorse.total.toFixed()).toBe('-150')
    expect(partialWorse.dailyLoss.toFixed()).toBe('150')

    // 分项亏了 200，部分快照只看到 -50 → 取更严的 -200
    const componentWorse = computeDailyPnl({
      account: account(),
      currentEquity: null,
      snapshots: [snap(DAY, '10000', 'day_roll'), snap(DAY + 2 * H, '9950', 'timer')],
      cashflows: [],
      rows: [row('c1', '-200', 3)],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(componentWorse.basis).toBe('fallback')
    expect(componentWorse.total.toFixed()).toBe('-200')
    expect(componentWorse.dailyLoss.toFixed()).toBe('200')

    // 既无当前权益又无起点且缺行情：标出 noEquity, noBaseline, missingPrices
    const allMissing = computeDailyPnl({
      account: account(),
      currentEquity: null,
      snapshots: [],
      cashflows: [],
      rows: [],
      positions: [pos([todayLot], '10')],
      specs,
      prices: new Map(),
      window,
    })
    expect(allMissing.basis).toBe('fallback')
    expect(allMissing.missing).toEqual(expect.arrayContaining(['noEquity', 'noBaseline', 'missingPrices']))
  })

  it('分项加起来对不上总权益变化时把差额放进 other，不藏起来', () => {
    const todayLot = {
      id: 't1',
      direction: 'long' as const,
      qty: '10',
      price: '100',
      time: DAY + H,
      fees: [{ kind: 'commission' as const, amount: '3', currency: 'USDT' }],
    }
    const result = computeDailyPnl({
      account: account(),
      currentEquity: reading('9940'),
      snapshots: [snap(DAY, '10000', 'day_roll')],
      cashflows: [flow(DAY + 2 * H, 'funding', '-5')],
      rows: [row('c1', '-30', 1, { fees: [{ amount: '2', currency: 'USDT' }] })],
      positions: [pos([todayLot], '10')],
      specs,
      prices: new Map([['P', '99']]),
      window,
    })
    // realized = -32, floating = -10, openFees = 3, funding = -5 → componentTotal = -50; equity delta = -60 → other = -10
    expect(result.realized.toFixed()).toBe('-32')
    expect(result.floating.toFixed()).toBe('-10')
    expect(result.openFees.toFixed()).toBe('3')
    expect(result.fees.toFixed()).toBe('5')
    expect(result.funding.toFixed()).toBe('-5')
    expect(result.total.toFixed()).toBe('-60')
    expect(result.other.toFixed()).toBe('-10')
  })

  it('兜底分项保留开仓手续费即时计入且不重算（#3642）', () => {
    const { matches, position } = pairFills(
      [
        {
          id: 'b1',
          seq: 0,
          side: 'buy',
          qty: '10',
          price: '100',
          time: DAY + H,
          kind: 'fill',
          fees: [{ kind: 'commission', amount: '4', currency: 'USDT' }],
        },
        {
          id: 's1',
          seq: 1,
          side: 'sell',
          qty: '4',
          price: '100',
          time: DAY + 2 * H,
          kind: 'fill',
          fees: [{ kind: 'commission', amount: '1', currency: 'USDT' }],
        },
      ],
      { ...PERP, allowShort: true },
      'fifo',
    )
    const own = { accountId: 'a', instrument: 'P', leg: 'net' as const }
    const result = computeDailyPnl({
      account: account(),
      currentEquity: null,
      snapshots: [],
      cashflows: [],
      rows: matches.map((m, i) => ({ ...m, ...own, key: String(i) }) as unknown as JournalRow),
      positions: [{ ...own, ...position, realizedPnl: [], fees: [] }],
      specs,
      prices: new Map([['P', '100']]),
      window,
    })
    expect(result.realized.toFixed()).toBe('-2.6')
    expect(result.openFees.toFixed()).toBe('2.4')
    expect(result.total.toFixed()).toBe('-5')
  })

  it('属性测试（固定种子）：随机生成一整天的成交、资金费、出入金与行情变动，每日盈亏恒等于 权益差 − 净转入', () => {
    let seed = 20261231
    const next = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }
    const randInt = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1))

    for (let trial = 0; trial < 25; trial += 1) {
      const startCash = new D(randInt(5000, 50000))
      let wallet = startCash
      let qty = ZERO
      let avgEntry = ZERO
      let price = new D(randInt(80, 120))
      // 模拟一部分隔夜仓位
      if (trial % 2 === 0) {
        qty = new D(randInt(-5, 5))
        avgEntry = new D(randInt(85, 115))
      }
      const day0Equity = wallet.plus(qty.times(price.minus(avgEntry)))
      const snapshots = [snap(DAY, day0Equity.toFixed(), 'day_roll')]
      const cashflows: Cashflow[] = []
      let netTransfer = ZERO
      let fundingReceived = ZERO
      let fundingPaid = ZERO

      const steps = randInt(15, 30)
      for (let step = 1; step <= steps; step += 1) {
        const at = DAY + step * 10 * M
        const roll = randInt(0, 3)
        if (roll === 0) {
          // 行情跳动
          price = D.max(new D(10), price.plus(randInt(-15, 15)))
        } else if (roll === 1) {
          // 成交（含开、平、反手与手续费）
          const delta = new D(randInt(-4, 4))
          if (!delta.isZero()) {
            const fee = new D(randInt(0, 5)).div(2)
            wallet = wallet.minus(fee)
            if (qty.isZero() || qty.gt(0) === delta.gt(0)) {
              const newQty = qty.plus(delta)
              avgEntry = qty.abs().times(avgEntry).plus(delta.abs().times(price)).div(newQty.abs())
              qty = newQty
            } else {
              const closed = D.min(qty.abs(), delta.abs())
              const sign = qty.gt(0) ? 1 : -1
              wallet = wallet.plus(closed.times(price.minus(avgEntry)).times(sign))
              const remain = qty.plus(delta)
              if (remain.isZero()) {
                qty = ZERO
                avgEntry = ZERO
              } else if (remain.gt(0) !== qty.gt(0)) {
                qty = remain
                avgEntry = price
              } else {
                qty = remain
              }
            }
          }
        } else if (roll === 2) {
          // 资金费（付或收）
          const amt = new D(randInt(-50, 50))
          if (!amt.isZero()) {
            wallet = wallet.plus(amt)
            if (amt.gt(0)) fundingReceived = fundingReceived.plus(amt)
            else fundingPaid = fundingPaid.plus(amt.abs())
            cashflows.push(flow(at, 'funding', amt.toFixed()))
          }
        } else {
          // 转入 / 转出
          const deposit = next() > 0.5
          const mag = new D(randInt(100, 2000))
          const amt = deposit ? mag : mag.negated()
          wallet = wallet.plus(amt)
          netTransfer = netTransfer.plus(amt)
          cashflows.push(flow(at, deposit ? 'deposit' : 'withdraw', amt.toFixed()))
        }

        const currentEquity = wallet.plus(qty.times(price.minus(avgEntry)))
        const result = computeDailyPnl({
          account: account(),
          currentEquity: reading(currentEquity.toFixed(), 'USDT', at),
          snapshots,
          cashflows,
          rows: [],
          positions: [],
          specs,
          prices: new Map([['P', price.toFixed()]]),
          window,
        })
        const expectedTotal = currentEquity.minus(day0Equity).minus(netTransfer)
        const expectedEquityLoss = D.max(ZERO, expectedTotal.minus(fundingReceived).negated())
        // 统一总规则：限额日亏取 max(权益算法日亏, 分项算法日亏)；本用例 rows 为空，分项日亏即 fundingPaid
        const expectedLoss = D.max(expectedEquityLoss, fundingPaid)
        expect(result.basis).toBe('equity')
        expect(result.total.eq(expectedTotal)).toBe(true)
        expect(result.dailyLoss.eq(expectedLoss)).toBe(true)
        expect(result.netTransfer.eq(netTransfer)).toBe(true)
        const componentTotal = result.realized.plus(result.floating).minus(result.openFees).plus(result.funding)
        expect(result.other.eq(result.total.minus(componentTotal))).toBe(true)
      }
    }
  })
})

describe('computeDailyPnl：限额不松于分项、缺数保护、币种换算与手续费返还（#3755）', () => {
  it('起点晚于 0 点时，起点之前已平亏损与起点之后权益跌幅合并计入日亏，并标 lateBaseline', () => {
    const start = DAY + 9 * H
    const result = computeDailyPnl({
      account: account(),
      currentEquity: reading('9300', 'USDT', DAY + 11 * H),
      snapshots: [snap(start, '9500', 'day_roll')],
      cashflows: [],
      rows: [row('pre1', '-500', 3)],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(result.basis).toBe('fallback')
    expect(result.missing).toContain('lateBaseline')
    // 起点前已平亏 500 + 起点后权益再跌 200 = 700
    expect(result.dailyLoss.toFixed()).toBe('700')
    expect(result.total.toFixed()).toBe('-700')
  })

  it('净转入只算到当前权益读数那一刻（读数之后的转入不扣减）', () => {
    const result = computeDailyPnl({
      account: account(),
      currentEquity: reading('10000', 'USDT', DAY + 4 * H),
      snapshots: [snap(DAY, '10000', 'day_roll')],
      cashflows: [flow(DAY + 5 * H, 'deposit', '1000')],
      rows: [],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(result.netTransfer.toFixed()).toBe('0')
    expect(result.total.toFixed()).toBe('0')
    expect(result.dailyLoss.toFixed()).toBe('0')
  })

  it('权益币种无法换算为账户币种时退回分项（按账户币种算）并标 equityCurrencyMismatch', () => {
    const cnyAcct = account({ currency: 'CNY' })
    const result = computeDailyPnl({
      account: cnyAcct,
      currentEquity: reading('9000', 'USD', DAY + 5 * H),
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD')],
      cashflows: [],
      rows: [row('cny1', '-200', 2, { pnlCurrency: 'CNY' })],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(result.basis).toBe('fallback')
    expect(result.currency).toBe('CNY')
    expect(result.missing).toContain('equityCurrencyMismatch')
    expect(result.dailyLoss.toFixed()).toBe('200')
  })

  it('手续费返还不抵亏损（代定）：fee_adjust 返还与负手续费返佣均不减少日亏限额', () => {
    const base = [snap(DAY, '10000', 'day_roll')]
    // 1. 平仓亏 500 + fee_adjust 返还 100 → 权益 9600，展示今日盈亏 -400，限额日亏 500
    const byCashflow = computeDailyPnl({
      account: account(),
      currentEquity: reading('9600'),
      snapshots: base,
      cashflows: [flow(DAY + 3 * H, 'fee_adjust', '100')],
      rows: [row('r1', '-500', 2)],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(byCashflow.total.toFixed()).toBe('-400')
    expect(byCashflow.dailyLoss.toFixed()).toBe('500')

    // 2. 毛亏 500 + 成交负手续费（返佣）-100 → 净盈亏 -400，权益 9600，限额日亏仍按 500 算
    const byTradeRebate = computeDailyPnl({
      account: account(),
      currentEquity: reading('9600'),
      snapshots: base,
      cashflows: [],
      rows: [row('r2', '-500', 2, { fees: [{ amount: '-100', currency: 'USDT' }] })],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(byTradeRebate.total.toFixed()).toBe('-400')
    expect(byTradeRebate.dailyLoss.toFixed()).toBe('500')
  })

  it('交易所转账未同步例外：限额按分项算免误锁，权益仅展示并标 transfersUnsynced', () => {
    const unsynced = account({
      source: 'live',
      venue: {
        link: 'connected',
        linkAt: DAY,
        baselined: true,
        hedge: false,
        mismatch: [],
      },
    })
    const result = computeDailyPnl({
      account: unsynced,
      currentEquity: reading('9000', 'USD', DAY + 2 * H),
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows: [],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 2 * H,
    })
    expect(result.basis).toBe('fallback')
    expect(result.missing).toContain('transfersUnsynced')
    expect(result.total.toFixed()).toBe('-1000')
    expect(result.dailyLoss.toFixed()).toBe('0')
  })

  it('转账已同步但资金费未同步时取 max(权益, 分项) 并标 fundingUnsynced；已同步晚起点跌 800 计 800', () => {
    const partialSync = account({
      source: 'live',
      venue: {
        link: 'connected',
        linkAt: DAY,
        baselined: true,
        hedge: false,
        mismatch: [],
        transferCheckedTo: DAY + 2 * H,
      },
    })
    const fundingGap = computeDailyPnl({
      account: partialSync,
      currentEquity: reading('9980', 'USD', DAY + 2 * H),
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows: [row('c1', '-60', 1)],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 2 * H,
    })
    expect(fundingGap.basis).toBe('fallback')
    expect(fundingGap.missing).toContain('fundingUnsynced')
    expect(fundingGap.missing).not.toContain('transfersUnsynced')
    expect(fundingGap.dailyLoss.toFixed()).toBe('60')

    const fullSync = account({
      source: 'live',
      venue: {
        link: 'connected',
        linkAt: DAY + 9 * H,
        baselined: true,
        hedge: false,
        mismatch: [],
        transferCheckedTo: DAY + 10 * H,
        fundingCheckedTo: DAY + 10 * H,
      },
    })
    const afterReconnect = computeDailyPnl({
      account: fullSync,
      currentEquity: reading('10000', 'USD', DAY + 10 * H),
      snapshots: [snap(DAY + 9 * H, '10800', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows: [],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 10 * H,
    })
    expect(afterReconnect.basis).toBe('fallback')
    expect(afterReconnect.missing).toEqual(['lateBaseline'])
    expect(afterReconnect.dailyLoss.toFixed()).toBe('800')
  })

  it('transferUnread 为真时即使水位较新也走转账未同步兜底；持续在线已追平 linkAt 时数小时后仍按权益算', () => {
    const unreadAcct = account({
      source: 'live',
      venue: {
        link: 'connected',
        linkAt: DAY,
        baselined: true,
        hedge: false,
        mismatch: [],
        transferCheckedTo: DAY + 2 * H,
        fundingCheckedTo: DAY + 2 * H,
        transferUnread: true,
      },
    })
    const unreadRes = computeDailyPnl({
      account: unreadAcct,
      currentEquity: reading('9000', 'USD', DAY + 2 * H),
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows: [],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 2 * H,
    })
    expect(unreadRes.basis).toBe('fallback')
    expect(unreadRes.missing).toContain('transfersUnsynced')
    expect(unreadRes.dailyLoss.toFixed()).toBe('0')

    // 持续在线：00:00 连上后首次同步把水位推进到 linkAt - 60s，3 小时后无转账、隔夜仓亏 500 仍应按权益触发
    const steadyLive = account({
      source: 'live',
      venue: {
        link: 'connected',
        linkAt: DAY + 10_000,
        baselined: true,
        hedge: false,
        mismatch: [],
        transferCheckedTo: DAY + 10_000 - 60_000,
        fundingCheckedTo: DAY + 10_000 - 60_000,
      },
    })
    const steadyRes = computeDailyPnl({
      account: steadyLive,
      currentEquity: reading('9500', 'USD', DAY + 3 * H),
      snapshots: [snap(DAY + 10_000, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows: [],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 3 * H,
    })
    expect(steadyRes.basis).toBe('equity')
    expect(steadyRes.missing).toEqual([])
    expect(steadyRes.dailyLoss.toFixed()).toBe('500')
  })

  it('权益读数过期（超过 60 秒或早于最新成交）标 staleEquity，不能掩盖分项亏损', () => {
    const staleByAge = computeDailyPnl({
      account: account(),
      currentEquity: reading('10000', 'USDT', DAY + H),
      snapshots: [snap(DAY, '10000', 'day_roll')],
      cashflows: [],
      rows: [row('c1', '-400', 1)],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + H + 61_000,
    })
    expect(staleByAge.basis).toBe('fallback')
    expect(staleByAge.missing).toContain('staleEquity')
    expect(staleByAge.dailyLoss.toFixed()).toBe('400')

    const staleByTrade = computeDailyPnl({
      account: account(),
      currentEquity: reading('10000', 'USDT', DAY + H),
      snapshots: [snap(DAY, '10000', 'day_roll')],
      cashflows: [],
      rows: [row('c2', '-350', 2)],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + H + 5_000,
    })
    expect(staleByTrade.basis).toBe('fallback')
    expect(staleByTrade.missing).toContain('staleEquity')
    expect(staleByTrade.dailyLoss.toFixed()).toBe('350')
  })

  it('随机属性测试（固定种子）：随机漏流水、起点晚、读数旧、断线过夜，限额日亏始终不小于分项日亏', () => {
    let seed = 20270101
    const next = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }
    const randInt = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1))

    for (let trial = 0; trial < 60; trial += 1) {
      const startCash = new D(randInt(5000, 30000))
      let wallet = startCash
      const lateStart = next() < 0.45
      const baseTime = lateStart ? DAY + randInt(1, 8) * H : DAY
      const overnightDisconnect = next() < 0.25
      let baseEquity: Dec | null = lateStart ? null : startCash

      const cashflows: Cashflow[] = []
      const rows: JournalRow[] = []
      let compRealizedNoRebate = ZERO
      let compFundingPaid = ZERO
      let compFeeAdjustPaid = ZERO

      const steps = randInt(8, 18)
      let lastReadingEquity = startCash
      let lastReadingAt = overnightDisconnect ? DAY - 4 * H : DAY

      for (let step = 1; step <= steps; step += 1) {
        const at = DAY + step * 30 * M
        if (baseEquity === null && at >= baseTime) {
          baseEquity = wallet
        }
        const roll = randInt(0, 3)
        if (roll === 0) {
          // 已平盈亏（含随机手续费或返佣）
          const gross = new D(randInt(-400, 400))
          const fee = new D(randInt(-20, 30))
          const net = gross.minus(fee)
          wallet = wallet.plus(net)
          const rebate = fee.lt(0) ? fee.abs() : ZERO
          compRealizedNoRebate = compRealizedNoRebate.plus(net.minus(rebate))
          rows.push(
            row(`t-${trial}-${step}`, gross.toFixed(), (at - DAY) / H, {
              closeTime: at,
              fees: fee.isZero() ? [] : [{ amount: fee.toFixed(), currency: 'USDT' }],
            }),
          )
        } else if (roll === 1) {
          // 资金费（50% 概率漏写进台账）
          const amt = new D(randInt(-80, 80))
          if (!amt.isZero()) {
            wallet = wallet.plus(amt)
            const recorded = next() < 0.5
            if (recorded) {
              cashflows.push(flow(at, 'funding', amt.toFixed()))
              if (amt.lt(0)) compFundingPaid = compFundingPaid.plus(amt.abs())
            }
          }
        } else if (roll === 2) {
          // 转入 / 转出（50% 概率漏写进台账）
          const mag = new D(randInt(100, 1500))
          const deposit = next() < 0.5
          const amt = deposit ? mag : mag.negated()
          wallet = wallet.plus(amt)
          if (next() < 0.5) {
            cashflows.push(flow(at, deposit ? 'deposit' : 'withdraw', amt.toFixed()))
          }
        } else {
          // 手续费返还或补扣
          const amt = new D(randInt(-30, 50))
          if (!amt.isZero()) {
            wallet = wallet.plus(amt)
            cashflows.push(flow(at, 'fee_adjust', amt.toFixed()))
            if (amt.lt(0)) compFeeAdjustPaid = compFeeAdjustPaid.plus(amt.abs())
          }
        }

        // 60% 概率刷新权益读数，40% 保留旧读数
        if (!overnightDisconnect && next() < 0.6) {
          lastReadingEquity = wallet
          lastReadingAt = at
        }

        const snapshots =
          baseEquity !== null ? [snap(baseTime, baseEquity.toFixed(), lateStart ? 'timer' : 'day_roll')] : []
        const result = computeDailyPnl({
          account: account(),
          currentEquity: reading(lastReadingEquity.toFixed(), 'USDT', lastReadingAt),
          snapshots,
          cashflows,
          rows,
          positions: [],
          specs,
          prices: new Map(),
          window,
        })
        const expectedComponentLoss = D.max(
          ZERO,
          compRealizedNoRebate.minus(compFundingPaid).minus(compFeeAdjustPaid).negated(),
        )
        expect(result.dailyLoss.gte(expectedComponentLoss)).toBe(true)
      }
    }
  })

  it('多币种日亏（代定）：USDT 亏 180、USDC 赚 70 时今日盈亏为 -110，日亏限额两端均算 180；含隔夜亏 50 时权益法算 230', () => {
    const synced = account({
      source: 'live',
      venue: {
        link: 'connected',
        linkAt: DAY,
        baselined: true,
        hedge: false,
        mismatch: [],
        transferCheckedTo: DAY + 5 * H,
        fundingCheckedTo: DAY + 5 * H,
      },
    })
    const rows: JournalRow[] = [
      row('usdt-loss', '-180', 2, { pnlCurrency: 'USDT' }),
      row('usdc-gain', '70', 3, { instrument: 'P_USDC', pnlCurrency: 'USDC' }),
    ]
    const eqRes = computeDailyPnl({
      account: synced,
      currentEquity: reading('9890', 'USD', DAY + 5 * H),
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows,
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(eqRes.basis).toBe('equity')
    expect(eqRes.total.toFixed()).toBe('-110')
    expect(eqRes.dailyLoss.toFixed()).toBe('180')

    // 转账未同步走分项兜底时同样不让 USDC +70 抵消 USDT -180
    const unsyncedRes = computeDailyPnl({
      account: account({
        source: 'live',
        venue: { link: 'connected', linkAt: DAY, baselined: true, hedge: false, mismatch: [] },
      }),
      currentEquity: reading('9890', 'USD', DAY + 5 * H),
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows,
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(unsyncedRes.basis).toBe('fallback')
    expect(unsyncedRes.total.toFixed()).toBe('-110')
    expect(unsyncedRes.dailyLoss.toFixed()).toBe('180')

    // 权益法独立验证：隔夜 USDT 仓位再亏 50（权益 9840，rawEquityDelta = -160），USDC 赚 70 仍不得抵扣 → 日亏 230
    const overnightRes = computeDailyPnl({
      account: synced,
      currentEquity: reading('9840', 'USD', DAY + 5 * H),
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows,
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(overnightRes.basis).toBe('equity')
    expect(overnightRes.total.toFixed()).toBe('-160')
    expect(overnightRes.dailyLoss.toFixed()).toBe('230')

    // 今日新开 USDC 浮盈 +70 同样不抵隔夜 USDT -50 与今日 USDT -180
    const openUsdcPos: PositionRow = {
      accountId: 'a',
      instrument: 'P_USDC',
      leg: 'net',
      qty: '1',
      avgPrice: '100',
      lots: [{ id: 'u1', direction: 'long', qty: '1', price: '100', time: DAY + 3 * H }],
      realizedPnl: [],
      fees: [],
    }
    const openFloatRes = computeDailyPnl({
      account: synced,
      currentEquity: reading('9840', 'USD', DAY + 5 * H),
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows: [row('usdt-loss-2', '-180', 2, { pnlCurrency: 'USDT' })],
      positions: [openUsdcPos],
      specs,
      prices: new Map([['P_USDC', '170']]),
      window,
      now: DAY + 5 * H,
    })
    expect(openFloatRes.total.toFixed()).toBe('-160')
    expect(openFloatRes.dailyLoss.toFixed()).toBe('230')
  })

  it('多币种日亏（代定）：币本位合约盈利不抵 USDT 亏损、其他币种亏损照常计入、与资金费返佣同存时不重复扣减', () => {
    const bnbAcct = account({
      source: 'live',
      venue: {
        link: 'connected',
        linkAt: DAY,
        baselined: true,
        hedge: false,
        mismatch: [],
        transferCheckedTo: DAY + 5 * H,
        fundingCheckedTo: DAY + 5 * H,
        balances: {
          at: DAY + 5 * H,
          equityUsd: '9940',
          items: [
            { ccy: 'USDT', equity: '9220', equityUsd: '9220', cash: '9220', available: '9220', frozen: '0' },
            { ccy: 'BNB', equity: '1.2', equityUsd: '720', cash: '1.2', available: '1.2', frozen: '0' },
          ],
        },
      },
    })
    // USDT 亏 180，币本位 BNB 合约赚 +0.2 BNB（按余额隐含汇率 600 USD/BNB 折 +120）→ 展示 -60，限额日亏 180
    const bnbGain = computeDailyPnl({
      account: bnbAcct,
      currentEquity: venueReportedEquity(bnbAcct),
      snapshots: [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })],
      cashflows: [],
      rows: [
        row('usdt-1', '-180', 2, { pnlCurrency: 'USDT' }),
        row('bnb-1', '0.2', 3, { instrument: 'BNB_INV', pnlCurrency: 'BNB' }),
      ],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(bnbGain.basis).toBe('equity')
    expect(bnbGain.total.toFixed()).toBe('-60')
    expect(bnbGain.dailyLoss.toFixed()).toBe('180')

    // 其他币种亏损时照常计入：USDT 亏 180 + USDC 亏 70 → 250；USDT 赚 50 + USDC 亏 120 → 70
    const bothLoss = computeDailyPnl({
      account: account(),
      currentEquity: reading('9750', 'USDT', DAY + 5 * H),
      snapshots: [snap(DAY, '10000', 'day_roll')],
      cashflows: [],
      rows: [
        row('u-loss', '-180', 2, { pnlCurrency: 'USDT' }),
        row('c-loss', '-70', 3, { instrument: 'P_USDC', pnlCurrency: 'USDC' }),
      ],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(bothLoss.total.toFixed()).toBe('-250')
    expect(bothLoss.dailyLoss.toFixed()).toBe('250')

    const usdcOnlyLoss = computeDailyPnl({
      account: account(),
      currentEquity: reading('9930', 'USDT', DAY + 5 * H),
      snapshots: [snap(DAY, '10000', 'day_roll')],
      cashflows: [],
      rows: [
        row('u-win', '50', 2, { pnlCurrency: 'USDT' }),
        row('c-loss-2', '-120', 3, { instrument: 'P_USDC', pnlCurrency: 'USDC' }),
      ],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(usdcOnlyLoss.total.toFixed()).toBe('-70')
    expect(usdcOnlyLoss.dailyLoss.toFixed()).toBe('70')

    // 与收到的资金费、手续费返佣同存时不得重复扣减：USDT -180，USDC 毛盈 +60 + 返佣 -10（净 +70）+ 收资金费 +20 → 权益 9910
    const usdcRebate = [{ amount: '-10', currency: 'USDC' }]
    const noDoubleDeduct = computeDailyPnl({
      account: account(),
      currentEquity: reading('9910', 'USDT', DAY + 5 * H),
      snapshots: [snap(DAY, '10000', 'day_roll')],
      cashflows: [flow(DAY + 4 * H, 'funding', '20', 'USDC', { instrument: 'P_USDC' })],
      rows: [
        row('u-l', '-180', 2, { pnlCurrency: 'USDT' }),
        row('c-w', '60', 3, { instrument: 'P_USDC', pnlCurrency: 'USDC', fees: usdcRebate }),
      ],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(noDoubleDeduct.total.toFixed()).toBe('-90')
    expect(noDoubleDeduct.dailyLoss.toFixed()).toBe('180')
  })

  it('隔夜别币止盈与 openTime 为空不重复扣减：昨日浮盈 290 今日平掉赚 300 算日亏 0；另亏 USDT 110 算 110', () => {
    const synced = account({
      source: 'live',
      venue: {
        link: 'connected',
        linkAt: DAY,
        baselined: true,
        hedge: false,
        mismatch: [],
        transferCheckedTo: DAY + 5 * H,
        fundingCheckedTo: DAY + 5 * H,
      },
    })
    const base = [snap(DAY, '10000', 'day_roll', 'USD', { source: 'exchange' })]
    const overnightUsdc = row('ov-usdc', '300', 2, {
      instrument: 'P_USDC',
      pnlCurrency: 'USDC',
      openTime: DAY - 10 * H,
    })

    // 表第 1 行：隔夜 USDC 仓昨日已浮盈 290，今日平掉共赚 300 → 权益 10010（+10），日亏必须为 0
    const row1 = computeDailyPnl({
      account: synced,
      currentEquity: reading('10010', 'USD', DAY + 5 * H),
      snapshots: base,
      cashflows: [],
      rows: [overnightUsdc],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(row1.basis).toBe('equity')
    expect(row1.total.toFixed()).toBe('10')
    expect(row1.dailyLoss.toFixed()).toBe('0')

    // 表第 2 行：同上隔夜 USDC 仓，另有今日 USDT 亏 110 → 权益 9900（-100），日亏必须为 110（不是 400）
    const row2 = computeDailyPnl({
      account: synced,
      currentEquity: reading('9900', 'USD', DAY + 5 * H),
      snapshots: base,
      cashflows: [],
      rows: [overnightUsdc, row('usdt-110', '-110', 3, { pnlCurrency: 'USDT' })],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(row2.basis).toBe('equity')
    expect(row2.total.toFixed()).toBe('-100')
    expect(row2.dailyLoss.toFixed()).toBe('110')

    // openTime 为空（缺开仓时间）同样不得从权益法重复扣减
    const nullOpenUsdc = row('null-open-usdc', '300', 2, {
      instrument: 'P_USDC',
      pnlCurrency: 'USDC',
      openTime: null,
    })
    const nullOpenOnly = computeDailyPnl({
      account: synced,
      currentEquity: reading('10010', 'USD', DAY + 5 * H),
      snapshots: base,
      cashflows: [],
      rows: [nullOpenUsdc],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(nullOpenOnly.total.toFixed()).toBe('10')
    expect(nullOpenOnly.dailyLoss.toFixed()).toBe('0')

    const nullOpenWithLoss = computeDailyPnl({
      account: synced,
      currentEquity: reading('9900', 'USD', DAY + 5 * H),
      snapshots: base,
      cashflows: [],
      rows: [nullOpenUsdc, row('usdt-110-b', '-110', 3, { pnlCurrency: 'USDT' })],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(nullOpenWithLoss.total.toFixed()).toBe('-100')
    expect(nullOpenWithLoss.dailyLoss.toFixed()).toBe('110')

    // 对照：USDC 仓今天开、今天平赚 300 → 权益 10300，日亏 0；币本位隔夜 BNB 止盈同样不误算
    const todayUsdc = computeDailyPnl({
      account: synced,
      currentEquity: reading('10300', 'USD', DAY + 5 * H),
      snapshots: base,
      cashflows: [],
      rows: [row('today-usdc', '300', 2, { instrument: 'P_USDC', pnlCurrency: 'USDC', openTime: DAY + H })],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(todayUsdc.total.toFixed()).toBe('300')
    expect(todayUsdc.dailyLoss.toFixed()).toBe('0')

    const bnbSynced = account({
      source: 'live',
      venue: {
        link: 'connected',
        linkAt: DAY,
        baselined: true,
        hedge: false,
        mismatch: [],
        transferCheckedTo: DAY + 5 * H,
        fundingCheckedTo: DAY + 5 * H,
        balances: {
          at: DAY + 5 * H,
          equityUsd: '10010',
          items: [
            { ccy: 'USDT', equity: '9410', equityUsd: '9410', cash: '9410', available: '9410', frozen: '0' },
            { ccy: 'BNB', equity: '1', equityUsd: '600', cash: '1', available: '1', frozen: '0' },
          ],
        },
      },
    })
    const overnightBnb = computeDailyPnl({
      account: bnbSynced,
      currentEquity: venueReportedEquity(bnbSynced),
      snapshots: base,
      cashflows: [],
      rows: [row('ov-bnb', '0.5', 2, { instrument: 'BNB_INV', pnlCurrency: 'BNB', openTime: DAY - 8 * H })],
      positions: [],
      specs,
      prices: new Map(),
      window,
      now: DAY + 5 * H,
    })
    expect(overnightBnb.total.toFixed()).toBe('10')
    expect(overnightBnb.dailyLoss.toFixed()).toBe('0')
  })

  it('随机属性测试（双向边界，含隔夜仓、USDC 与币本位）：既不松于只计账户币种旧算法，也不凭空多算日亏', () => {
    // 独立实现主线旧算法（只统计账户币种的已平、今日新开浮盈与开仓手续费），不依赖 computeDailyPnl 内部口径
    const legacyAccountCurrencyDailyLoss = (input: {
      accountCurrency: string
      rows: readonly JournalRow[]
      positions: readonly PositionRow[]
      prices: ReadonlyMap<string, string>
    }): Dec => {
      let realized = ZERO
      let floating = ZERO
      let openFees = ZERO
      for (const r of input.rows) {
        if (r.accountId !== 'a' || r.closeTime < window.start || r.closeTime >= window.end) continue
        const res = resultOf(r)
        if (!res || r.pnlCurrency !== input.accountCurrency) continue
        realized = realized.plus(res.net)
      }
      for (const p of input.positions) {
        if (p.accountId !== 'a') continue
        const lots = p.lots.filter((lot) => lot.time >= window.start && lot.time < window.end)
        if (lots.length === 0) continue
        const spec = specs.get(p.instrument)
        const last = input.prices.get(p.instrument)
        if (spec && pnlCurrency(spec) === input.accountCurrency) {
          for (const lot of lots) {
            for (const fee of lot.fees ?? []) {
              if (fee.currency === input.accountCurrency) openFees = openFees.plus(dec(fee.amount))
            }
          }
        }
        if (!spec || last === undefined) continue
        const money = unrealizedPnl({ qty: p.qty, avgPrice: p.avgPrice, lots }, spec, last)
        if (money && money.currency === input.accountCurrency) floating = floating.plus(dec(money.amount))
      }
      return D.max(ZERO, realized.plus(floating).minus(openFees).negated())
    }

    // 独立计算「逐项相加」日亏（账户币种净额 + 非账户币种仅亏损部分 + 付出资金费/调账）用于校验上界
    const componentOnlyLoss = (input: {
      accountCurrency: string
      rows: readonly JournalRow[]
      positions: readonly PositionRow[]
      cashflows: readonly Cashflow[]
      prices: ReadonlyMap<string, string>
      toAcc: (amt: Dec, ccy: string) => Dec | null
    }): Dec => {
      let acc = ZERO
      const other = new Map<string, Dec>()
      const addOther = (ccy: string, v: Dec) => other.set(ccy, (other.get(ccy) ?? ZERO).plus(v))
      for (const r of input.rows) {
        if (r.accountId !== 'a' || r.closeTime < window.start || r.closeTime >= window.end) continue
        const res = resultOf(r)
        if (!res) continue
        const net = input.toAcc(res.net, r.pnlCurrency)
        if (net === null) continue
        if (r.pnlCurrency === input.accountCurrency) acc = acc.plus(net)
        else addOther(r.pnlCurrency, net)
      }
      for (const p of input.positions) {
        if (p.accountId !== 'a') continue
        const lots = p.lots.filter((lot) => lot.time >= window.start && lot.time < window.end)
        if (lots.length === 0) continue
        const spec = specs.get(p.instrument)
        const posCcy = spec ? pnlCurrency(spec) : null
        if (spec && posCcy !== null && input.toAcc(ZERO, posCcy) !== null) {
          for (const lot of lots) {
            for (const fee of lot.fees ?? []) {
              const v = input.toAcc(dec(fee.amount), fee.currency)
              if (v !== null && v.gt(0)) {
                if (posCcy === input.accountCurrency) acc = acc.minus(v)
                else addOther(posCcy, v.negated())
              }
            }
          }
        }
        const last = input.prices.get(p.instrument)
        if (!spec || last === undefined) continue
        const money = unrealizedPnl({ qty: p.qty, avgPrice: p.avgPrice, lots }, spec, last)
        if (!money) continue
        const v = input.toAcc(dec(money.amount), money.currency)
        if (v === null) continue
        if (money.currency === input.accountCurrency) acc = acc.plus(v)
        else addOther(money.currency, v)
      }
      for (const cf of input.cashflows) {
        if (cf.kind !== 'funding' && cf.kind !== 'fee_adjust') continue
        const v = input.toAcc(dec(cf.amount), cf.currency)
        if (v === null || !v.lt(0)) continue
        if (cf.currency === input.accountCurrency) acc = acc.plus(v)
        else addOther(cf.currency, v)
      }
      let otherNeg = ZERO
      for (const v of other.values()) {
        if (v.lt(0)) otherNeg = otherNeg.plus(v)
      }
      return D.max(ZERO, acc.plus(otherNeg).negated())
    }

    let seed = 37652026
    const next = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }
    const randInt = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1))

    const currencySets: readonly (readonly ('USDT' | 'USDC' | 'BNB')[])[] = [
      ['USDT'],
      ['USDT', 'USDC'],
      ['USDT', 'BNB'],
      ['USDT', 'USDC', 'BNB'],
    ]
    let equityBasisHits = 0
    let usdcGainHits = 0
    let bnbGainHits = 0
    let overnightOtherGainHits = 0
    let upperBoundChecked = 0

    for (const ccys of currencySets) {
      for (let trial = 0; trial < 100; trial += 1) {
        const bnbRate = new D(randInt(300, 800))
        const includeBnbRate = next() < 0.85
        // 一半试验专门生成「无资金费收入、无返还、无别币今日新开盈利但含隔夜别币止盈」以密集校验上界
        const upperFocus = trial % 2 === 1
        const lateStart = !upperFocus && next() < 0.35
        const baseTime = lateStart ? DAY + randInt(1, 6) * H : DAY
        const startEquity = new D(randInt(8000, 20000))
        let walletUsd = startEquity
        let baseEquity: Dec | null = lateStart ? null : startEquity
        let lastReadingEquity = startEquity
        let lastReadingAt = DAY

        const rows: JournalRow[] = []
        const cashflows: Cashflow[] = []
        const positions: PositionRow[] = []
        const toUsd = (amt: Dec, ccy: 'USDT' | 'USDC' | 'BNB') => (ccy === 'BNB' ? amt.times(bnbRate) : amt)
        const toAcc = (amt: Dec, ccy: string): Dec | null => {
          if (ccy === 'USDT' || ccy === 'USDC' || ccy === 'USD') return amt
          if (ccy === 'BNB' && includeBnbRate) return amt.times(bnbRate)
          return null
        }

        const steps = randInt(6, 12)
        for (let step = 1; step <= steps; step += 1) {
          const at = DAY + step * 30 * M
          if (baseEquity === null && at >= baseTime) baseEquity = walletUsd
          const ccy = ccys[randInt(0, ccys.length - 1)]!
          let inst = 'BNB_INV'
          if (ccy === 'USDT') inst = 'P'
          else if (ccy === 'USDC') inst = 'P_USDC'
          const roll = randInt(0, 4)
          if (roll <= 1) {
            const isOvernight = next() < (upperFocus ? 0.5 : 0.3)
            const isNullOpen = !isOvernight && next() < 0.15
            const rawNum =
              upperFocus && !isOvernight && !isNullOpen && ccy !== 'USDT' ? randInt(-250, 0) : randInt(-250, 250)
            const gross = ccy === 'BNB' ? new D(rawNum).div(500) : new D(rawNum)
            const feeNum = upperFocus ? randInt(0, 20) : randInt(-15, 20)
            const fee = ccy === 'BNB' ? new D(feeNum).div(500) : new D(feeNum)
            const net = gross.minus(fee)
            // 隔夜仓大部分盈亏已体现在昨日 0 点权益，今日仅落袋增量部分；当日新开仓全部落袋进今日权益
            const deltaNum = randInt(-40, 40)
            const deltaVal = ccy === 'BNB' ? new D(deltaNum).div(500) : new D(deltaNum)
            const todayDelta = isOvernight || isNullOpen ? deltaVal : gross
            walletUsd = walletUsd.plus(toUsd(todayDelta.minus(fee), ccy))
            if (ccy === 'USDC' && net.gt(0)) usdcGainHits += 1
            if (ccy === 'BNB' && net.gt(0)) bnbGainHits += 1
            if ((isOvernight || isNullOpen) && ccy !== 'USDT' && net.gt(0)) overnightOtherGainHits += 1
            let openTime: number | null = at - randInt(1, 20) * M
            if (isOvernight) openTime = DAY - randInt(1, 24) * H
            else if (isNullOpen) openTime = null
            rows.push(
              row(`mc-${trial}-${step}`, gross.toFixed(), (at - DAY) / H, {
                instrument: inst,
                openTime,
                closeTime: at,
                pnlCurrency: ccy,
                fees: fee.isZero() ? [] : [{ amount: fee.toFixed(), currency: ccy }],
              }),
            )
          } else if (roll === 2) {
            const amtNum = upperFocus ? randInt(-60, 0) : randInt(-60, 60)
            if (amtNum !== 0) {
              const amt = ccy === 'BNB' ? new D(amtNum).div(500) : new D(amtNum)
              walletUsd = walletUsd.plus(toUsd(amt, ccy))
              if (next() < 0.7) {
                const kind = next() < 0.7 ? 'funding' : 'fee_adjust'
                cashflows.push(flow(at, kind, amt.toFixed(), ccy, { instrument: kind === 'funding' ? inst : null }))
              }
            }
          } else if (roll === 3) {
            const magNum = randInt(50, 500)
            const signed = next() < 0.5 ? magNum : -magNum
            const amt = ccy === 'BNB' ? new D(signed).div(500) : new D(signed)
            walletUsd = walletUsd.plus(toUsd(amt, ccy))
            if (next() < 0.7) cashflows.push(flow(at, signed > 0 ? 'deposit' : 'withdraw', amt.toFixed(), ccy))
          } else {
            const openPrice = ccy === 'BNB' ? randInt(400, 700) : randInt(80, 120)
            const qty = String(randInt(1, 3))
            const feeNum = upperFocus ? randInt(0, 8) : randInt(-4, 8)
            const fee = ccy === 'BNB' ? new D(feeNum).div(500) : new D(feeNum)
            walletUsd = walletUsd.minus(toUsd(fee, ccy))
            positions.push({
              accountId: 'a',
              instrument: inst,
              leg: 'net',
              qty,
              avgPrice: String(openPrice),
              lots: [
                {
                  id: `lot-${trial}-${step}`,
                  direction: next() < 0.5 ? 'long' : 'short',
                  qty,
                  price: String(openPrice),
                  time: at,
                  fees: fee.isZero() ? [] : [{ amount: fee.toFixed(), currency: ccy }],
                },
              ],
              realizedPnl: [],
              fees: [],
            })
          }

          const prices = new Map<string, string>()
          if (next() < 0.9) prices.set('P', String(randInt(70, 130)))
          if (next() < 0.9) prices.set('P_USDC', String(randInt(70, 130)))
          if (next() < 0.9) prices.set('BNB_INV', String(randInt(350, 750)))

          let liveFloatUsd = ZERO
          for (const p of positions) {
            const spec = specs.get(p.instrument)
            const last = prices.get(p.instrument)
            if (!spec || last === undefined) continue
            const money = unrealizedPnl({ qty: p.qty, avgPrice: p.avgPrice, lots: p.lots }, spec, last)
            if (money) {
              liveFloatUsd = liveFloatUsd.plus(toUsd(dec(money.amount), money.currency as 'USDT' | 'USDC' | 'BNB'))
            }
          }

          if (next() < 0.75) {
            lastReadingEquity = walletUsd.plus(liveFloatUsd)
            lastReadingAt = at
          }

          const synced = next() < 0.7
          const acct = account({
            source: 'live',
            venue: {
              link: 'connected',
              linkAt: DAY,
              baselined: true,
              hedge: false,
              mismatch: [],
              transferCheckedTo: synced ? at : undefined,
              fundingCheckedTo: synced ? at : undefined,
              balances: {
                at: lastReadingAt,
                equityUsd: lastReadingEquity.toFixed(),
                items: includeBnbRate
                  ? [
                      { ccy: 'USDT', equity: '5000', equityUsd: '5000', cash: '5000', available: '5000', frozen: '0' },
                      {
                        ccy: 'BNB',
                        equity: '2',
                        equityUsd: bnbRate.times(2).toFixed(),
                        cash: '2',
                        available: '2',
                        frozen: '0',
                      },
                    ]
                  : [{ ccy: 'USDT', equity: '5000', equityUsd: '5000', cash: '5000', available: '5000', frozen: '0' }],
              },
            },
          })

          const snapshots =
            baseEquity !== null
              ? [snap(baseTime, baseEquity.toFixed(), lateStart ? 'timer' : 'day_roll', 'USD', { source: 'exchange' })]
              : []
          const result = computeDailyPnl({
            account: acct,
            currentEquity: venueReportedEquity(acct),
            snapshots,
            cashflows,
            rows,
            positions,
            specs,
            prices,
            window,
            now: at,
          })
          if (result.basis === 'equity') equityBasisHits += 1

          // 下界：任何组合下日亏均不松于只计账户币种的旧算法
          const legacyLoss = legacyAccountCurrencyDailyLoss({ accountCurrency: 'USDT', rows, positions, prices })
          expect(result.dailyLoss.gte(legacyLoss)).toBe(true)

          // 上界：无资金费收入、无手续费返还、别的币无今天新开盈利时，日亏不得超过「权益跌幅」与「逐项相加」里较大的那个
          const hasPositiveFundingOrRebate =
            cashflows.some((cf) => (cf.kind === 'funding' || cf.kind === 'fee_adjust') && dec(cf.amount).gt(0)) ||
            rows.some((r) => r.fees.some((f) => dec(f.amount).lt(0))) ||
            positions.some((p) => p.lots.some((l) => (l.fees ?? []).some((f) => dec(f.amount).lt(0))))
          const hasTodayOpenedOtherProfit =
            rows.some((r) => {
              if (r.pnlCurrency === 'USDT' || r.openTime === null || r.openTime <= baseTime) return false
              const res = resultOf(r)
              return res !== null && res.net.gt(0)
            }) ||
            positions.some((p) => {
              const spec = specs.get(p.instrument)
              const last = prices.get(p.instrument)
              if (!spec || last === undefined || pnlCurrency(spec) === 'USDT') return false
              const postLots = p.lots.filter((l) => l.time > baseTime && l.time <= lastReadingAt)
              if (postLots.length === 0) return false
              const m = unrealizedPnl({ qty: p.qty, avgPrice: p.avgPrice, lots: postLots }, spec, last)
              return m !== null && dec(m.amount).gt(0)
            })
          if (!lateStart && !hasPositiveFundingOrRebate && !hasTodayOpenedOtherProfit) {
            const compLoss = componentOnlyLoss({
              accountCurrency: 'USDT',
              rows,
              positions,
              cashflows,
              prices,
              toAcc,
            })
            let netTransferUpToReading = ZERO
            let transferOk = synced && baseEquity !== null
            for (const cf of cashflows) {
              if (cf.kind !== 'deposit' && cf.kind !== 'withdraw') continue
              if (cf.time <= baseTime || cf.time > lastReadingAt) continue
              const v = toAcc(dec(cf.amount), cf.currency)
              if (v === null) {
                transferOk = false
                break
              }
              netTransferUpToReading = netTransferUpToReading.plus(v)
            }
            const equityDrop =
              transferOk && baseEquity !== null
                ? D.max(ZERO, lastReadingEquity.minus(baseEquity).minus(netTransferUpToReading).negated())
                : ZERO
            const upperBound = D.max(equityDrop, compLoss)
            expect(result.dailyLoss.lte(upperBound)).toBe(true)
            upperBoundChecked += 1
          }
        }
      }
    }
    expect(equityBasisHits).toBeGreaterThan(0)
    expect(usdcGainHits).toBeGreaterThan(0)
    expect(bnbGainHits).toBeGreaterThan(0)
    expect(overnightOtherGainHits).toBeGreaterThan(0)
    expect(upperBoundChecked).toBeGreaterThan(0)
  })
})
