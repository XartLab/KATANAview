// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { TradeInput } from './actions.ts'
import { utcClock } from './journal-clock.ts'
import { filterRows, NO_PLAYBOOK, periodRange, type JournalFilter } from './journal-filter.ts'
import {
  calendarMonth,
  computeStats,
  statsByCurrency,
  statsByPlaybook,
  statTripOf,
  type StatTrip,
} from './journal-stats.ts'
import { createLedger } from './ledger-store.ts'
import { createMemoryPort } from './port.ts'
import { BTC_PERP, ETH_PERP, T0, usdt } from './test-data.ts'
import type { Trip } from './trips.ts'

// 日志统计用一组固定的成交算，下面每个数都是手算的（时间都是 UTC，T0 = 2026-10-01 星期四 00:00）。统计按「一笔交易」算（空仓到空仓，#579）。
//
// 账户 A（USDT，FIFO），BTC 永续每手乘数 1、ETH 永续同；手续费都是 USDT。
//   周四 10-01
//     09:00 买 1 BTC @100（费 0.1）  10:30 卖 1 @110（费 0.1）
//        → 第 1 笔：多头，毛 +10，费 0.2，净 +9.8，持仓 90 分钟
//     14:00 卖 2 BTC @120（费 0.2，开空 2）  15:00 买 1 @118（费 0.1）  16:00 买 1 @125（费 0.1）
//        → 第 2 笔：空头，一次开仓 2、分两次平；毛 (120−118)+(120−125) = −3，费 0.2+0.1+0.1 = 0.4，净 −3.4，持仓 120 分钟
//          （以前按行数成两笔：+1.8 和 −5.2，笔数、胜率、连赢连亏都不同）
//   周五 10-02
//     09:30 买 2 BTC @100（费 0.2）  11:30 卖 2 @95（费 0.2）
//        → 第 3 笔：多头 2 手，毛 −10，费 0.4，净 −10.4，持仓 120 分钟
//   周一 10-05
//     10:00 卖 1 BTC @200  10:45 买 1 @190（都没有手续费）
//        → 第 4 笔：空头，毛 +10，净 +10，持仓 45 分钟
//     20:00 买 1 ETH @100  21:00 卖 1 @100（没有手续费）
//        → 第 5 笔：多头，毛 0，净 0（平局），持仓 60 分钟
//
// 按平仓时间排：+9.8、−3.4、−10.4、+10、0。
// 笔数 5；盈利 2（第 1、4 笔），亏损 2（第 2、3 笔），平局 1。
// 净盈亏 = 9.8−3.4−10.4+10+0 = 6.0；盈利合计 19.8，亏损合计 13.8。
// 胜率 2/5 = 0.4；盈亏比 19.8/13.8 = 1.4347…；平均盈 9.9，平均亏 −6.9，平均盈亏比 9.9/6.9 = 1.4347…
// 最好 +10，最差 −10.4。
// 权益曲线（累计净盈亏）：9.8、6.4、−4.0、6.0、6.0。高点依次 9.8、9.8、9.8、9.8、9.8，
//   回撤依次 0、3.4、13.8、3.8、3.8 → 最大回撤 13.8；恢复系数 6.0/13.8 = 0.4347…
// 日盈亏：周四 6.4（2 笔），周五 −10.4（1 笔），周一 10（2 笔）→ 交易日 3，盈利天数 2，日均盈亏 2，日均笔数 5/3。
// 夏普：日盈亏同上（均值 2，标准差 10.8885…），2 / 10.8885… × √252 = 2.9158…
// 连赢最多 1（第 1 笔，第 2 笔亏断开；第 4 笔后是平局），连亏最多 2（第 2、3 笔）。手续费合计 0.2+0.4+0.4 = 1.0 USDT。
// 平均持仓 (90+120+120+45+60)/5 = 87 分钟 = 5 220 000 毫秒。活跃周期 10-01 到 10-05 共 5 天，最后交易日 2026-10-05。
// 按小时（平仓的 UTC 小时）：10 点 +9.8+10 = 19.8（2 笔）、11 点 −10.4、16 点 −3.4、21 点 0。
// 按星期：周一 +10（2 笔）、周四 +6.4（2 笔）、周五 −10.4（1 笔）。
// 按品种：BTC 净 6.0（4 笔），ETH 净 0（1 笔）；成交额（开仓价与平仓价各算一次）BTC 1×210 + (2×120+1×118+1×125) + 2×195 + 1×390 = 1473，ETH 200。

const NOW = T0 + 40 * 24 * 3600_000
let counter = 0
const at = (day: number, hour: number, minute = 0) => T0 + day * 86_400_000 + hour * 3_600_000 + minute * 60_000

async function build() {
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => NOW,
    newId: () => String(++counter),
  })
  await ledger.ready
  const account = (ledger.action({ type: 'account.create', name: 'A', currency: 'USDT' }, 'ui') as { id: string }).id
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  ledger.action({ type: 'instrument.upsert', spec: ETH_PERP }, 'ui')
  const t = (
    instrument: string,
    side: 'buy' | 'sell',
    qty: string,
    price: string,
    time: number,
    fee?: string,
  ): TradeInput => ({ instrument, side, qty, price, time, fees: fee ? [usdt(fee)] : [] })
  const BTC = BTC_PERP.ref
  const ETH = ETH_PERP.ref
  const result = ledger.action(
    {
      type: 'trade.add',
      account,
      trades: [
        t(BTC, 'buy', '1', '100', at(0, 9), '0.1'),
        t(BTC, 'sell', '1', '110', at(0, 10, 30), '0.1'),
        t(BTC, 'sell', '2', '120', at(0, 14), '0.2'),
        t(BTC, 'buy', '1', '118', at(0, 15), '0.1'),
        t(BTC, 'buy', '1', '125', at(0, 16), '0.1'),
        t(BTC, 'buy', '2', '100', at(1, 9, 30), '0.2'),
        t(BTC, 'sell', '2', '95', at(1, 11, 30), '0.2'),
        t(BTC, 'sell', '1', '200', at(4, 10)),
        t(BTC, 'buy', '1', '190', at(4, 10, 45)),
        t(ETH, 'buy', '1', '100', at(4, 20)),
        t(ETH, 'sell', '1', '100', at(4, 21)),
      ],
    },
    'ui',
  )
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true, added: 11 })
  return { ledger, account }
}

/** 台账派生的一笔笔交易，转成统计的输入。 */
const tripsOf = (ledger: Awaited<ReturnType<typeof build>>['ledger']): StatTrip[] =>
  (ledger.queryAll({ kind: 'trips' }) as Trip[]).map((trip) => statTripOf(trip))

const money = (value: { toFixed: () => string } | null) => value?.toFixed() ?? null

describe('日志的行', () => {
  it('每笔开平仓一行，按平仓时间排；FIFO 下一笔平仓吃掉几个批次就是几行', async () => {
    const { ledger } = await build()
    const rows = ledger.journalRows()
    expect(rows.map((r) => [r.instrument, r.direction, r.qty, r.pnl, r.ticks])).toEqual([
      [BTC_PERP.ref, 'long', '1', '10', '100'],
      [BTC_PERP.ref, 'short', '1', '2', '20'],
      [BTC_PERP.ref, 'short', '1', '-5', '-50'],
      [BTC_PERP.ref, 'long', '2', '-10', '-50'],
      [BTC_PERP.ref, 'short', '1', '10', '100'],
      [ETH_PERP.ref, 'long', '1', '0', '0'],
    ])
    expect(rows.map((r) => r.fees)).toEqual([
      [{ currency: 'USDT', amount: '0.2' }],
      [{ currency: 'USDT', amount: '0.2' }],
      [{ currency: 'USDT', amount: '0.2' }],
      [{ currency: 'USDT', amount: '0.4' }],
      [],
      [],
    ])
    // 同一份快照再取是同一个数组；有了新成交就重算
    expect(ledger.journalRows()).toBe(rows)
  })

  it('备注与剧本挂在平仓那笔成交上，行里读得到', async () => {
    const { ledger } = await build()
    const playbook = (ledger.action({ type: 'playbook.create', name: '突破', icon: '🚀' }, 'ui') as { id: string }).id
    const rows = ledger.journalRows()
    ledger.action({ type: 'trade.annotate', id: rows[3].closeId, note: '追高了', playbookId: playbook }, 'ui')
    const after = ledger.journalRows()
    expect(after[3]).toMatchObject({ note: '追高了', playbookId: playbook })
    expect(after[0]).toMatchObject({ note: '', playbookId: null })
  })

  it('归档账户的行不算', async () => {
    const { ledger, account } = await build()
    ledger.action({ type: 'account.update', account, patch: { archived: true } }, 'ui')
    expect(ledger.journalRows()).toHaveLength(0)
  })
})

describe('日志统计：一组固定成交，手算的数', () => {
  it('卡片与高级统计', async () => {
    const { ledger } = await build()
    const [stats] = statsByCurrency(tripsOf(ledger), { clock: utcClock })
    expect(stats.currency).toBe('USDT')
    expect([stats.trades, stats.wins, stats.losses, stats.breakeven, stats.incomplete]).toEqual([5, 2, 2, 1, 0])
    expect(money(stats.netPnl)).toBe('6')
    expect(money(stats.grossProfit)).toBe('19.8')
    expect(money(stats.grossLoss)).toBe('13.8')
    expect(stats.winRate).toBeCloseTo(0.4, 12)
    expect(stats.profitFactor).toBeCloseTo(19.8 / 13.8, 12)
    expect(money(stats.avgWin)).toBe('9.9')
    expect(money(stats.avgLoss)).toBe('-6.9')
    expect(stats.payoffRatio).toBeCloseTo(9.9 / 6.9, 12)
    // 期望值 = 6 ÷ 5 笔；也等于 0.4 × 9.9 + 0.4 × (−6.9) + 0.2 × 0
    expect(money(stats.expectancy)).toBe('1.2')
    expect(money(stats.best)).toBe('10')
    expect(money(stats.worst)).toBe('-10.4')
    expect(money(stats.maxDrawdown)).toBe('13.8')
    expect(stats.recoveryFactor).toBeCloseTo(6 / 13.8, 12)
    expect(stats.sharpe).toBeCloseTo(2.9158, 3)
    expect([stats.maxConsecWins, stats.maxConsecLosses]).toEqual([1, 2])
    expect(stats.fees).toEqual([{ currency: 'USDT', amount: '1' }])
    expect([stats.activeDays, stats.activityPeriodDays, stats.lastTradeDay]).toEqual([3, 5, '2026-10-05'])
    expect(money(stats.avgDailyPnl)).toBe('2')
    expect(stats.winningDays).toBe(2)
    expect(stats.avgTradesPerDay).toBeCloseTo(5 / 3, 12)
    expect(stats.avgHoldMs).toBe(5_220_000)
  })

  it('权益曲线：每笔平仓后的累计净盈亏；日线是每个交易日收盘后的累计', async () => {
    const { ledger } = await build()
    const [stats] = statsByCurrency(tripsOf(ledger), { clock: utcClock })
    expect(stats.curve.map((p) => p.equity.toFixed())).toEqual(['9.8', '6.4', '-4', '6', '6'])
    expect(stats.dailyCurve.map((p) => [p.day, p.equity.toFixed()])).toEqual([
      ['2026-10-01', '6.4'],
      ['2026-10-02', '-4'],
      ['2026-10-05', '6'],
    ])
    expect(stats.dailyCurve[0].time).toBe(at(0, 0))
  })

  it('按小时、按星期、按品种', async () => {
    const { ledger } = await build()
    const [stats] = statsByCurrency(tripsOf(ledger), { clock: utcClock })
    const hours = stats.byHour.filter((h) => h.trades > 0).map((h) => [h.hour, h.net.toFixed(), h.trades])
    expect(hours).toEqual([
      [10, '19.8', 2],
      [11, '-10.4', 1],
      [16, '-3.4', 1],
      [21, '0', 1],
    ])
    expect(stats.byHour).toHaveLength(24)
    const weekdays = stats.byWeekday.filter((d) => d.trades > 0).map((d) => [d.weekday, d.net.toFixed(), d.trades])
    expect(weekdays).toEqual([
      [0, '10', 2],
      [3, '6.4', 2],
      [4, '-10.4', 1],
    ])
    expect(stats.bySymbol.map((s) => [s.instrument, s.net.toFixed(), s.trades, s.notional.toFixed()])).toEqual([
      [BTC_PERP.ref, '6', 4, '1473'],
      [ETH_PERP.ref, '0', 1, '200'],
    ])
  })

  it('夏普的年化天数可设：365 天与 252 天差 √(365/252) 倍', async () => {
    const { ledger } = await build()
    const rows = tripsOf(ledger)
    const a = computeStats('USDT', rows, { clock: utcClock, annualDays: 252 }).sharpe!
    const b = computeStats('USDT', rows, { clock: utcClock, annualDays: 365 }).sharpe!
    expect(b / a).toBeCloseTo(Math.sqrt(365 / 252), 12)
  })

  it('没有成交时：笔数 0，比率是 null，不是 0 也不是 NaN', () => {
    const stats = computeStats('USDT', [], { clock: utcClock })
    expect(stats.trades).toBe(0)
    expect([
      stats.winRate,
      stats.profitFactor,
      stats.avgWin,
      stats.avgLoss,
      stats.sharpe,
      stats.recoveryFactor,
      stats.expectancy,
    ]).toEqual([null, null, null, null, null, null, null])
    expect(stats.maxDrawdown.toFixed()).toBe('0')
    expect(stats.lastTradeDay).toBeNull()
  })

  it('只有盈利：盈亏比是无穷大；只有一个交易日：夏普是 null', async () => {
    const { ledger } = await build()
    const [first, , , fourth] = tripsOf(ledger)
    const winners = computeStats('USDT', [first, fourth], { clock: utcClock })
    expect(winners.profitFactor).toBe(Number.POSITIVE_INFINITY)
    expect(winners.payoffRatio).toBeNull()
    expect(winners.maxConsecWins).toBe(2)
    expect(computeStats('USDT', [first], { clock: utcClock }).sharpe).toBeNull()
  })
})

describe('日志统计：币种分开、缺开仓数据的笔、进行中的笔', () => {
  it('不同币种的账户各算各的，不换算；一笔里平的比仓位多，多出来的那段不算盈亏，这一笔照算并记在 incomplete 里', async () => {
    const { ledger } = await build()
    const cny = (ledger.action({ type: 'account.create', name: 'B', currency: 'CNY' }, 'ui') as { id: string }).id
    ledger.action(
      {
        type: 'instrument.upsert',
        spec: { ref: 'SH600000@ledger', kind: 'stock', base: '600000', quote: 'CNY', tickSize: '0.01', qtyStep: '100' },
      },
      'ui',
    )
    const fee = { kind: 'commission', amount: '5', currency: 'CNY' } as const
    ledger.action(
      {
        type: 'trade.add',
        account: cny,
        trades: [
          { instrument: 'SH600000@ledger', side: 'buy', qty: '1000', price: '10', time: at(2, 2), fees: [fee] },
          // 卖出的比持仓多 200 股：多出来的这段没有开仓数据
          { instrument: 'SH600000@ledger', side: 'sell', qty: '1200', price: '11', time: at(2, 3), fees: [fee] },
        ],
      },
      'ui',
    )
    const groups = statsByCurrency(tripsOf(ledger), { clock: utcClock })
    expect(groups.map((g) => g.currency)).toEqual(['USDT', 'CNY'])
    // 股票：毛 (11−10)×1000 = 1000，费 5+5，净 990；缺开仓的 200 股不算盈亏
    expect(groups[1]).toMatchObject({ trades: 1, incomplete: 1 })
    expect(groups[1].netPnl.toFixed()).toBe('990')
    expect(groups[1].fees).toEqual([{ currency: 'CNY', amount: '10' }])
    // USDT 那一组不受影响
    expect(groups[0]).toMatchObject({ trades: 5, incomplete: 0 })
    expect(groups[0].netPnl.toFixed()).toBe('6')
    const missing = ledger.journalRows().find((r) => r.flags.includes('missingOpen'))!
    expect(missing).toMatchObject({ pnl: null, openPrice: null, qty: '200' })
  })

  it('一笔分多次加减仓、分几次平：只数一笔，盈亏、手续费合起来算', async () => {
    const { ledger } = await build()
    const trips = tripsOf(ledger)
    // 固定成交里 14:00 开空 2、分两次平的那一笔：以前按行数是两笔（+1.8、−5.2），现在是一笔（−3.4）
    const split = trips.find((trip) => trip.holdMs === 120 * 60_000 && trip.direction === 'short')!
    expect(split).toMatchObject({ pnl: '-3', fees: [{ currency: 'USDT', amount: '0.4' }] })
    const stats = computeStats('USDT', [split], { clock: utcClock })
    expect(stats).toMatchObject({ trades: 1, wins: 0, losses: 1 })
    expect(stats.netPnl.toFixed()).toBe('-3.4')
    // 日志的行仍是两行：行是日志页的单位，统计不再按它数
    expect(ledger.journalRows().filter((row) => row.direction === 'short' && row.closeTime < at(1, 0))).toHaveLength(2)
  })

  it('进行中的笔（还没回到空仓）不进任何统计：笔数、胜率、手续费、成交额、权益曲线都不含它', async () => {
    const { ledger, account } = await build()
    const before = statsByCurrency(tripsOf(ledger), { clock: utcClock })[0]
    // 买入 2 个 BTC 再卖出 1 个：这一笔有一段已平（毛 +10），但还留着 1 个
    ledger.action(
      {
        type: 'trade.add',
        account,
        trades: [
          { instrument: BTC_PERP.ref, side: 'buy', qty: '2', price: '100', time: at(6, 1), fees: [usdt('0.2')] },
          { instrument: BTC_PERP.ref, side: 'sell', qty: '1', price: '110', time: at(6, 2), fees: [usdt('0.1')] },
        ],
      },
      'ui',
    )
    const trips = tripsOf(ledger)
    expect(trips.at(-1)).toMatchObject({ status: 'open', pnl: '10', closeTime: null })
    const after = statsByCurrency(trips, { clock: utcClock })[0]
    expect(after).toEqual(before)
    // 日志的行里这次部分平仓已经有一行，但它不是一笔已平的交易
    expect(ledger.journalRows()).toHaveLength(7)
    // 只有进行中的笔：这个币种没有统计
    expect(statsByCurrency(trips.slice(-1), { clock: utcClock })).toEqual([])
  })
})

describe('交易日历', () => {
  it('2026 年 10 月：星期一在前，10-01 是星期四；周汇总是这一周里本月日子的净盈亏与有交易的天数', async () => {
    const { ledger } = await build()
    const [stats] = statsByCurrency(tripsOf(ledger), { clock: utcClock })
    const weeks = calendarMonth(stats, 2026, 10, utcClock)
    expect(weeks).toHaveLength(5)
    expect(weeks[0].days.map((d) => [d.day, d.inMonth])).toEqual([
      ['2026-09-28', false],
      ['2026-09-29', false],
      ['2026-09-30', false],
      ['2026-10-01', true],
      ['2026-10-02', true],
      ['2026-10-03', true],
      ['2026-10-04', true],
    ])
    expect(weeks[0].days[3]).toMatchObject({ date: 1, trades: 2 })
    expect(weeks[0].days[3].net?.toFixed()).toBe('6.4')
    expect(weeks[0].days[4].net?.toFixed()).toBe('-10.4')
    expect(weeks[0].days[5].net).toBeNull()
    // 第 1 周：6.4 − 10.4 = −4，2 个交易日；第 2 周：周一 +10，1 个交易日
    expect([weeks[0].net.toFixed(), weeks[0].activeDays]).toEqual(['-4', 2])
    expect([weeks[1].net.toFixed(), weeks[1].activeDays]).toEqual(['10', 1])
    expect(weeks[1].days[0]).toMatchObject({ day: '2026-10-05', trades: 2 })
    expect(weeks[2].net.toFixed()).toBe('0')
    expect(weeks[4].days.at(-1)!.day).toBe('2026-11-01')
    expect(weeks[4].days.at(-1)!.inMonth).toBe(false)
  })

  it('一个月正好排满整数周时不多出一行（2026 年 6 月 1 日是星期一，30 天 → 5 行）', () => {
    expect(calendarMonth({ days: [] }, 2026, 6, utcClock)).toHaveLength(5)
    // 2026 年 2 月：2 月 1 日是星期日，28 天 → 5 行；2027 年 2 月 1 日是星期一，28 天 → 4 行
    expect(calendarMonth({ days: [] }, 2027, 2, utcClock)).toHaveLength(4)
  })
})

describe('剧本统计', () => {
  it('每个剧本对属于它的交易单独算；没挂剧本的是 null 那一组', async () => {
    const { ledger } = await build()
    const a = (ledger.action({ type: 'playbook.create', name: '突破' }, 'ui') as { id: string }).id
    const b = (ledger.action({ type: 'playbook.create', name: '回踩' }, 'ui') as { id: string }).id
    const trips = ledger.queryAll({ kind: 'trips' }) as Trip[]
    // 突破：第 1 笔（+9.8）；回踩：第 2、3 笔（−3.4、−10.4）；第 4、5 笔不挂。剧本挂在每一笔最后一次平仓的成交上
    const closeOf = (trip: Trip) => trip.steps.filter((step) => step.effect === 'close').at(-1)!.fillId
    ledger.action({ type: 'trade.annotate', id: closeOf(trips[0]), playbookId: a }, 'ui')
    ledger.action({ type: 'trade.annotate', id: closeOf(trips[1]), playbookId: b }, 'ui')
    ledger.action({ type: 'trade.annotate', id: closeOf(trips[2]), playbookId: b }, 'ui')
    const playbookOf = new Map(
      (ledger.queryAll({ kind: 'trades' }) as { id: string; playbookId: string | null }[]).map((t) => [
        t.id,
        t.playbookId,
      ]),
    )
    const stat = (ledger.queryAll({ kind: 'trips' }) as Trip[]).map((trip) =>
      statTripOf(trip, playbookOf.get(closeOf(trip)) ?? null),
    )
    const map = statsByPlaybook(stat, 'USDT', { clock: utcClock })
    expect(map.get(a)).toMatchObject({ trades: 1, wins: 1, winRate: 1, profitFactor: Number.POSITIVE_INFINITY })
    expect(map.get(a)!.netPnl.toFixed()).toBe('9.8')
    expect(map.get(b)).toMatchObject({ trades: 2, wins: 0, winRate: 0, profitFactor: 0 })
    expect(map.get(b)!.netPnl.toFixed()).toBe('-13.8')
    expect(map.get(null)).toMatchObject({ trades: 2 })
    expect(map.get(null)!.netPnl.toFixed()).toBe('10')
  })
})

describe('过滤', () => {
  // 现在 = 2026-10-11 12:00 UTC（星期日）
  const now = Date.UTC(2026, 9, 11, 12)
  const base: JournalFilter = {
    period: 'all',
    from: '',
    to: '',
    account: '',
    source: '',
    instrument: '',
    playbook: '',
    fills: '',
  }
  const range = (period: JournalFilter['period'], from = '', to = '', at = now) =>
    periodRange({ period, from, to }, at, utcClock)

  it('时段：按本地日历的天切，含今天；3 月 / 1 年往前数同一天，那个月没有这天落到月末', () => {
    expect(range('all')).toEqual({ from: null, to: null })
    expect(range('today')).toEqual({ from: Date.UTC(2026, 9, 11), to: Date.UTC(2026, 9, 12) })
    expect(range('7d').from).toBe(Date.UTC(2026, 9, 5))
    expect(range('30d').from).toBe(Date.UTC(2026, 8, 12))
    expect(range('3m').from).toBe(Date.UTC(2026, 6, 11))
    expect(range('1y').from).toBe(Date.UTC(2025, 9, 11))
    expect(range('3m', '', '', Date.UTC(2026, 4, 31, 8)).from).toBe(Date.UTC(2026, 1, 28))
    expect(range('3m', '', '', Date.UTC(2026, 0, 15)).from).toBe(Date.UTC(2025, 9, 15))
  })

  it('自定义：起止日都含；写不成日期的那一头当不限', () => {
    expect(range('custom', '2026-10-02', '2026-10-02')).toEqual({
      from: Date.UTC(2026, 9, 2),
      to: Date.UTC(2026, 9, 3),
    })
    expect(range('custom', '2026-10-02', '')).toEqual({ from: Date.UTC(2026, 9, 2), to: null })
    expect(range('custom', '2026-02-30', 'x')).toEqual({ from: null, to: null })
  })

  it('按时段、账户、来源、成交精度、品种、剧本过滤行', async () => {
    const { ledger, account } = await build()
    const rows = ledger.journalRows()
    const pass = (filter: Partial<JournalFilter>) =>
      filterRows(rows, { ...base, ...filter }, now, utcClock).map((r) => rows.indexOf(r) + 1)
    expect(pass({})).toEqual([1, 2, 3, 4, 5, 6])
    expect(pass({ period: 'custom', from: '2026-10-02', to: '2026-10-02' })).toEqual([4])
    expect(pass({ period: '7d' })).toEqual([5, 6])
    expect(pass({ instrument: ETH_PERP.ref })).toEqual([6])
    expect(pass({ account })).toEqual([1, 2, 3, 4, 5, 6])
    expect(pass({ account: 'nope' })).toEqual([])
    // 来源：这个账户是手工的；没有回放账户，筛回放什么也没有
    expect(pass({ source: 'manual' })).toEqual([1, 2, 3, 4, 5, 6])
    expect(pass({ source: 'replay' })).toEqual([])
    // 成交精度：手工账户的都是真实成交；按 K 线估算的回放行只在 estimated 里，real 里没有，空是两种都算
    expect(pass({ fills: 'real' })).toEqual([1, 2, 3, 4, 5, 6])
    expect(pass({ fills: 'estimated' })).toEqual([])
    const mixed = rows.map((row, index) => (index === 1 ? { ...row, estimated: true } : row))
    const fills = (value: JournalFilter['fills']) =>
      filterRows(mixed, { ...base, fills: value }, now, utcClock).map((r) => mixed.indexOf(r) + 1)
    expect(fills('real')).toEqual([1, 3, 4, 5, 6])
    expect(fills('estimated')).toEqual([2])
    expect(fills('')).toEqual([1, 2, 3, 4, 5, 6])
    const playbook = (ledger.action({ type: 'playbook.create', name: '突破' }, 'ui') as { id: string }).id
    ledger.action({ type: 'trade.annotate', id: rows[0].closeId, playbookId: playbook }, 'ui')
    const fresh = ledger.journalRows()
    expect(filterRows(fresh, { ...base, playbook }, now, utcClock)).toHaveLength(1)
    expect(filterRows(fresh, { ...base, playbook: NO_PLAYBOOK }, now, utcClock)).toHaveLength(5)
  })
})
