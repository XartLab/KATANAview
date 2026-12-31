// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type PositionRow,
  type JournalRow,
  type Account,
  type InstrumentSpec,
  type Trade,
  type Cashflow,
  type BookLeaf,
  utcClock,
  dec,
  pairFills,
} from '@katanaview/ledger'
import { consecutiveLosses, dailyPnl, dayWindow, exposureOf, openingOrderIds, topShare } from './metrics.ts'

// 各项当前值，期望值都是手算的。时钟用 UTC，日界线 2026-10-01 00:00 到 2026-10-02 00:00。

const DAY = Date.UTC(2026, 9, 1)
const H = 3600_000
const window = dayWindow(utcClock, DAY + 5 * H)

const account = { id: 'a', currency: 'USDT' } as Account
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

describe('dayWindow', () => {
  it('按时钟的日历：UTC 0 点到次日 0 点；跨日换 key', () => {
    expect(window).toEqual({ key: '2026-10-01', start: DAY, end: DAY + 24 * H })
    expect(dayWindow(utcClock, DAY + 24 * H).key).toBe('2026-10-02')
    expect(dayWindow(utcClock, DAY + 24 * H - 1).key).toBe('2026-10-01')
  })
})

describe('dailyPnl：今日已平净盈亏 + 今日新开仓位的浮动', () => {
  const position = (lots: PositionRow['lots'], qty = '10'): PositionRow =>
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
  const today = { id: 't1', direction: 'long' as const, qty: '10', price: '100', time: DAY + 2 * H }
  const overnight = { id: 't0', direction: 'long' as const, qty: '5', price: '90', time: DAY - 3 * H }

  it('已平扣手续费：毛 −30、手续费 2 → 净 −32；昨天的平仓不算', () => {
    const rows = [row('c1', '-30', 1, { fees: [{ amount: '2', currency: 'USDT' }] }), row('c2', '-500', -2)]
    const result = dailyPnl({ account, rows, positions: [], specs, prices: new Map(), window })
    expect(result.realized.toFixed()).toBe('-32')
    expect(result.total.toFixed()).toBe('-32')
  })

  it('浮动只计今天新开的仓：今天 10 @100、现价 94 → −60；隔夜的 5 @90 不计', () => {
    const result = dailyPnl({
      account,
      rows: [],
      positions: [position([overnight, today], '15')],
      specs,
      prices: new Map([['P', '94']]),
      window,
    })
    expect(result.floating.toFixed()).toBe('-60')
  })

  it('已平加浮动：−32 + (−60) = −92', () => {
    const result = dailyPnl({
      account,
      rows: [row('c1', '-30', 1, { fees: [{ amount: '2', currency: 'USDT' }] })],
      positions: [position([today])],
      specs,
      prices: new Map([['P', '94']]),
      window,
    })
    expect(result.total.toFixed()).toBe('-92')
  })

  it('没有行情的今日新仓：浮动不算，数出缺几个；别的币种的行不算进来也数出来', () => {
    const result = dailyPnl({
      account,
      rows: [row('c1', '-7', 1, { pnlCurrency: 'BTC' })],
      positions: [position([today])],
      specs,
      prices: new Map(),
      window,
    })
    expect(result.floating.toFixed()).toBe('0')
    expect(result).toMatchObject({ missingPrices: 1, otherCurrency: 1 })
    expect(result.realized.toFixed()).toBe('0')
  })

  it('缺开仓数据的行（pnl 是 null）不算', () => {
    const result = dailyPnl({
      account,
      rows: [row('c1', null as unknown as string, 1)],
      positions: [],
      specs,
      prices: new Map(),
      window,
    })
    expect(result.total.toFixed()).toBe('0')
  })
})

describe('dailyPnl：没平仓位的开仓手续费成交时就算（#3642）', () => {
  type Fill = [id: string, side: 'buy' | 'sell', qty: string, price: string, hours: number, fee: string, ccy?: string]
  /** 成交配对成日志行和仓位，跟台账走同一个 pairFills。 */
  const daily = (fills: Fill[], last: string | null, method: 'fifo' | 'average' = 'fifo') => {
    const { matches, position } = pairFills(
      fills.map(([id, side, qty, price, hours, fee, currency = 'USDT'], seq) => ({
        id,
        seq,
        side,
        qty,
        price,
        time: DAY + hours * H,
        kind: 'fill' as const,
        fees: [{ kind: 'commission' as const, amount: fee, currency }],
      })),
      { ...PERP, allowShort: true },
      method,
    )
    const own = { accountId: 'a', instrument: 'P', leg: 'net' as const }
    const result = dailyPnl({
      account,
      rows: matches.map((match, index) => ({ ...match, ...own, key: String(index) }) as unknown as JournalRow),
      positions: position.lots.length ? [{ ...own, ...position, realizedPnl: [], fees: [] }] : [],
      specs,
      prices: new Map(last === null ? [] : [['P', last]]),
      window,
    })
    const { realized, floating, openFees, total } = result
    return { realized: +realized, floating: +floating, openFees: +openFees, total: +total }
  }
  const open: Fill = ['b1', 'buy', '10', '100', 1, '4']

  it('开仓、价格没动：今日就是 −手续费；没有行情也一样', () => {
    expect(daily([open], '100')).toEqual({ realized: 0, floating: 0, openFees: 4, total: -4 })
    expect(daily([open], null).total).toBe(-4)
  })

  it('分笔开仓：每一笔的手续费都算', () => {
    expect(daily([open, ['b2', 'buy', '5', '102', 2, '2']], '102')).toMatchObject({ openFees: 6, total: 14 })
  })

  it.each(['fifo', 'average'] as const)('平掉四成再全平：平仓那一刻今日只多出平仓手续费，不重算（%s）', (method) => {
    // 价格一直是 100，今日 = −(付过的手续费)
    const part: Fill = ['s1', 'sell', '4', '100', 2, '1']
    const rest: Fill = ['s2', 'sell', '6', '100', 3, '1.5']
    expect(daily([open], '100', method).total).toBe(-4)
    expect(daily([open, part], '100', method)).toEqual({ realized: -2.6, floating: 0, openFees: 2.4, total: -5 })
    expect(daily([open, part, rest], '100', method)).toEqual({ realized: -6.5, floating: 0, openFees: 0, total: -6.5 })
  })

  it('反手：平仓、开仓各用自己那一份', () => {
    expect(daily([open, ['s1', 'sell', '15', '100', 2, '6']], '100')).toEqual({
      realized: -8,
      floating: 0,
      openFees: 2,
      total: -10,
    })
  })

  it('隔夜仓位：手续费跟浮动一样今天不计；今天平掉，跟以前一样整笔算在今天', () => {
    const old: Fill = ['b0', 'buy', '10', '100', -3, '4']
    expect(daily([old], '90')).toEqual({ realized: 0, floating: 0, openFees: 0, total: 0 })
    expect(daily([old, ['b1', 'buy', '5', '100', 1, '2']], '100')).toMatchObject({ openFees: 2, total: -2 })
    expect(daily([old, ['s1', 'sell', '10', '90', 1, '3']], '90').total).toBe(-107)
  })

  it('手续费用别的币付：没有汇率不换算，开着和平掉以后都不计', () => {
    const bnb: Fill = ['b1', 'buy', '10', '100', 1, '0.01', 'BNB']
    expect(daily([bnb], '100').total).toBe(0)
    expect(daily([bnb, ['s1', 'sell', '10', '100', 2, '0.01', 'BNB']], '100').total).toBe(0)
  })
})

describe('dailyPnl：今日结算的资金费（#3650）', () => {
  const flow = (id: string, amount: string, time: number, extra: Partial<Cashflow> = {}): Cashflow =>
    ({
      id,
      accountId: 'a',
      time,
      kind: 'funding',
      currency: 'USDT',
      amount,
      instrument: 'P',
      note: '',
      ...extra,
    }) as Cashflow

  it('隔夜仓位今日付资金费：隔夜浮亏不计，但今日结算的资金费算进今日，没有行情也算', () => {
    const overnight: PositionRow = {
      accountId: 'a',
      instrument: 'P',
      leg: 'net',
      qty: '10',
      avgPrice: '100',
      lots: [{ id: 'old', direction: 'long', qty: '10', price: '100', time: DAY - 3 * H, fees: [] }],
      realizedPnl: [],
      fees: [],
    }
    const result = dailyPnl({
      account,
      rows: [],
      positions: [overnight],
      cashflows: [flow('f1', '-12.5', DAY + 8 * H)],
      specs,
      prices: new Map([['P', '90']]),
      window,
    })
    expect(result.floating.toFixed()).toBe('0')
    expect(result.funding.toFixed()).toBe('-12.5')
    expect(result.fundingPaid.toFixed()).toBe('12.5')
    expect(result.total.toFixed()).toBe('-12.5')
    expect(result.lossTotal.toFixed()).toBe('-12.5')
    const noQuote = dailyPnl({
      account,
      rows: [],
      positions: [overnight],
      cashflows: [flow('f1', '-12.5', DAY + 8 * H)],
      specs,
      prices: new Map(),
      window,
    })
    expect(noQuote.funding.toFixed()).toBe('-12.5')
    expect(noQuote.fundingPaid.toFixed()).toBe('12.5')
    expect(noQuote.total.toFixed()).toBe('-12.5')
    expect(noQuote.lossTotal.toFixed()).toBe('-12.5')
  })

  it('今日盈亏收付相抵，日亏口径只计付出的资金费且逐笔分开看（三个示例）', () => {
    // 例 1：亏 60、收到 40 → 今日盈亏 -20，日亏口径按亏 60 算
    const lossAndReceive = dailyPnl({
      account,
      rows: [row('c1', '-60', 1)],
      positions: [],
      cashflows: [flow('f1', '40', DAY + 8 * H)],
      specs,
      prices: new Map(),
      window,
    })
    expect(lossAndReceive.funding.toFixed()).toBe('40')
    expect(lossAndReceive.fundingPaid.toFixed()).toBe('0')
    expect(lossAndReceive.total.toFixed()).toBe('-20')
    expect(lossAndReceive.lossTotal.toFixed()).toBe('-60')

    // 例 2：亏 60、付出 40 → 今日盈亏 -100，日亏口径按亏 100 算
    const lossAndPay = dailyPnl({
      account,
      rows: [row('c1', '-60', 1)],
      positions: [],
      cashflows: [flow('f2', '-40', DAY + 8 * H)],
      specs,
      prices: new Map(),
      window,
    })
    expect(lossAndPay.funding.toFixed()).toBe('-40')
    expect(lossAndPay.fundingPaid.toFixed()).toBe('40')
    expect(lossAndPay.total.toFixed()).toBe('-100')
    expect(lossAndPay.lossTotal.toFixed()).toBe('-100')

    // 例 3：付 40、收 30 → 今日盈亏 -10，日亏口径不先相抵、算 40
    const payAndReceive = dailyPnl({
      account,
      rows: [],
      positions: [],
      cashflows: [flow('f3', '-40', DAY + 8 * H), flow('f4', '30', DAY + 16 * H)],
      specs,
      prices: new Map(),
      window,
    })
    expect(payAndReceive.funding.toFixed()).toBe('-10')
    expect(payAndReceive.fundingPaid.toFixed()).toBe('40')
    expect(payAndReceive.total.toFixed()).toBe('-10')
    expect(payAndReceive.lossTotal.toFixed()).toBe('-40')

    // 纯收到资金费：今日盈亏计正收益，日亏口径不产生亏损
    const gainOnly = dailyPnl({
      account,
      rows: [],
      positions: [],
      cashflows: [flow('f5', '20', DAY + 8 * H)],
      specs,
      prices: new Map(),
      window,
    })
    expect(gainOnly.funding.toFixed()).toBe('20')
    expect(gainOnly.fundingPaid.toFixed()).toBe('0')
    expect(gainOnly.total.toFixed()).toBe('20')
    expect(gainOnly.lossTotal.toFixed()).toBe('0')
  })

  it('只算本账户今日 [start, end) 的同币种资金费；出入金、其他流水与异币种资金费不混算', () => {
    const result = dailyPnl({
      account,
      rows: [],
      positions: [],
      cashflows: [
        flow('exact-start', '-5', window.start),
        flow('before-start', '-99', window.start - 1),
        flow('at-end', '-88', window.end),
        flow('other-account', '-77', DAY + H, { accountId: 'b' }),
        flow('deposit', '1000', DAY + H, { kind: 'deposit', instrument: null }),
        flow('withdraw', '-500', DAY + H, { kind: 'withdraw', instrument: null }),
        flow('interest', '-10', DAY + H, { kind: 'interest', instrument: null }),
        flow('other-ccy', '-0.1', DAY + H, { currency: 'BTC' }),
      ],
      specs,
      prices: new Map(),
      window,
    })
    expect(result.funding.toFixed()).toBe('-5')
    expect(result.fundingPaid.toFixed()).toBe('5')
    expect(result.total.toFixed()).toBe('-5')
    expect(result.lossTotal.toFixed()).toBe('-5')
    expect(result.otherCurrency).toBe(1)
  })
})

describe('consecutiveLosses：今日末尾连续亏损的平仓笔数', () => {
  const run = (nets: string[], threshold = '0') =>
    consecutiveLosses(
      nets.map((net, index) => row(`c${index}`, net, index + 1)),
      account,
      window,
      dec(threshold),
    )

  it('盈利断开：亏 亏 盈 亏 亏 亏 → 3', () => {
    expect(run(['-1', '-1', '5', '-1', '-1', '-1'])).toBe(3)
  })
  it('平局断开', () => {
    expect(run(['-1', '0', '-1'])).toBe(1)
  })
  it('亏损要达到阈值才算一次亏，小亏断开：阈值 10，亏 20、亏 5、亏 30 → 1', () => {
    expect(run(['-20', '-5', '-30'], '10')).toBe(1)
    expect(run(['-20', '-10', '-30'], '10')).toBe(3)
  })
  it('一次平仓吃了几个开仓批次（几行）算一笔，净额合起来判：同一笔平仓两行 −3、+1 → 净 −2 算一次亏', () => {
    const rows = [row('c1', '-3', 1), row('c1', '1', 1, { key: 'k2' }), row('c2', '-1', 2)]
    expect(consecutiveLosses(rows, account, window, dec('0'))).toBe(2)
  })
  it('昨天的不算', () => {
    expect(consecutiveLosses([row('c1', '-1', -2), row('c2', '-1', -1)], account, window, dec('0'))).toBe(0)
  })
})

describe('openingOrderIds：今日开仓成交的委托', () => {
  const fill = (
    id: string,
    side: 'buy' | 'sell',
    qty: string,
    hours: number,
    orderId: string | null,
    kind: Trade['kind'] = 'fill',
  ) =>
    ({
      id,
      accountId: 'a',
      instrument: 'P',
      kind,
      side,
      qty,
      price: '100',
      time: DAY + hours * H,
      seq: 0,
      orderId,
    }) as Trade

  it('开仓算，平仓不算；反手那一张里超出仓位的部分算开仓', () => {
    const trades = [
      fill('t1', 'buy', '10', 1, 'o1'), // 开
      fill('t2', 'sell', '4', 2, 'o2'), // 减
      fill('t3', 'sell', '10', 3, 'o3'), // 平掉 6 再反向开 4 → 开仓
      fill('t4', 'buy', '4', 4, 'o4'), // 平空，不算
    ]
    expect([...openingOrderIds(trades, account, window)].sort()).toEqual(['o1', 'o3'])
  })
  it('昨天开的仓今天平，不算今天的开仓；期初仓位不是委托', () => {
    const trades = [fill('t0', 'buy', '5', -3, null, 'opening'), fill('t1', 'sell', '5', 1, 'o1')]
    expect([...openingOrderIds(trades, account, window)]).toEqual([])
  })
  it('同一张委托分几笔成交只算一张；没有委托号用成交号', () => {
    const trades = [fill('t1', 'buy', '1', 1, 'o1'), fill('t2', 'buy', '1', 2, 'o1'), fill('t3', 'buy', '1', 3, null)]
    expect([...openingOrderIds(trades, account, window)].sort()).toEqual(['o1', 't3'])
  })
})

describe('exposureOf 与 topShare', () => {
  const leaf = (instrument: string, mv: string | null, currency = 'USDT', held = true): BookLeaf =>
    ({ account: { id: 'a' }, instrument, mv, currency, held }) as BookLeaf

  it('市值取绝对值相加（多空都算敞口）；没有行情的、别的币种的不算，数出来', () => {
    const exposure = exposureOf([leaf('A', '600'), leaf('B', '-400'), leaf('C', null), leaf('D', '9', 'BTC')], account)
    expect(exposure.gross.toFixed()).toBe('1000')
    expect(exposure).toMatchObject({ unpriced: 1, otherCurrency: 1 })
  })
  it('Top-1：600 / 1000 = 0.6；只有一个品种不适用', () => {
    expect(topShare(exposureOf([leaf('A', '600'), leaf('B', '-400')], account))).toEqual({
      instrument: 'A',
      share: 0.6,
    })
    expect(topShare(exposureOf([leaf('A', '600')], account))).toBeNull()
    expect(topShare(exposureOf([], account))).toBeNull()
  })
  it('对冲账户同一品种两条腿的敞口相加', () => {
    const exposure = exposureOf([leaf('A', '300'), leaf('A', '-200'), leaf('B', '100')], account)
    expect(exposure.byInstrument.get('A')!.toFixed()).toBe('500')
    expect(topShare(exposure)).toEqual({ instrument: 'A', share: 500 / 600 })
  })
  it('只有在途、没有仓位的叶行（held 是 false）不算仓位敞口', () => {
    expect(exposureOf([leaf('A', null, 'USDT', false)], account).gross.toFixed()).toBe('0')
  })
})
