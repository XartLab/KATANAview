// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  computeDailyPnl,
  dayWindow,
  venueReportedEquity,
  D,
  type Dec,
  ZERO,
  pairFills,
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
const specs = new Map([['P', PERP]])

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
})
