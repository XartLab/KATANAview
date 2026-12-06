// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { buildDailyNav, NAV_MIN_ANNUALIZE_DAYS, type DayClose, type NavFill } from './daily-nav.ts'
import { dec } from './num.ts'
import type { FillIn, SpecIn } from './pairing.ts'
import { fifoRounds, roundExcursion, roundStats } from './rounds.ts'
import golden from './nav-rounds.golden.json' with { type: 'json' }

// 手算的金样例（#2728）：nav-rounds.golden.json 里每个场景的 note 写了怎么算的。跟 daily-nav.vectors.json（TSP 原函数跑出）互补：
// 那边只有 A 股多头，这边覆盖反手、可做空、基础币手续费、期初持仓、卖超、补成交冲正、回撤区间与年化。
// 小数比到 6 位（分摊费用除不尽，如 30 × 0.2 ÷ 0.4995）。

const fixed = (value: { toFixed(places: number): string }) => value.toFixed(6)
const six = (text: string) => Number(text).toFixed(6)
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10)

describe('FIFO 回合：手算金样例', () => {
  for (const scenario of golden.rounds) {
    it(scenario.name, () => {
      const result = fifoRounds(scenario.fills as FillIn[], scenario.spec as SpecIn, 'X', utcDay)
      expect(result.rounds.length).toBe(scenario.expect.rounds.length)
      result.rounds.forEach((round, index) => {
        const want = scenario.expect.rounds[index]
        const label = `第 ${index + 1} 个回合`
        expect(round.openId, label).toBe(want.openId)
        expect(round.closeId, label).toBe(want.closeId)
        expect(round.direction, label).toBe(want.direction)
        expect(fixed(round.qty), `${label} 数量`).toBe(six(want.qty))
        expect(fixed(round.gross), `${label} 毛盈亏`).toBe(six(want.gross))
        expect(fixed(round.openFee), `${label} 开仓费`).toBe(six(want.openFee))
        expect(fixed(round.closeFee), `${label} 平仓费`).toBe(six(want.closeFee))
        expect(fixed(round.net), `${label} 净盈亏`).toBe(six(want.net))
        expect(fixed(round.lotQty), `${label} 批次原量`).toBe(six(want.lotQty))
        expect(fixed(round.lotLeft), `${label} 批次剩余`).toBe(six(want.lotLeft))
      })
      const unmatched = result.unmatched.reduce((sum, match) => sum + Number(match.qty), 0)
      expect(unmatched.toFixed(6)).toBe(six(scenario.expect.unmatchedQty))

      const stats = roundStats(result.rounds)
      const want = scenario.expect.stats
      expect(stats.rounds).toBe(want.rounds)
      expect(stats.wins).toBe(want.wins)
      expect(stats.losses).toBe(want.losses)
      expect(stats.breakeven).toBe(want.breakeven)
      expect(stats.winRate).toBe(want.winRate)
      expect(stats.avgWin === null ? null : fixed(stats.avgWin)).toBe(want.avgWin === null ? null : six(want.avgWin))
      expect(stats.avgLoss === null ? null : fixed(stats.avgLoss)).toBe(
        want.avgLoss === null ? null : six(want.avgLoss),
      )
      if (want.payoffRatio === null) expect(stats.payoffRatio).toBeNull()
      else expect(stats.payoffRatio!).toBeCloseTo(want.payoffRatio, 10)
      expect(fixed(stats.expectancy!)).toBe(six(want.expectancy))
      expect(stats.maxLossStreak).toBe(want.maxLossStreak)
      expect(fixed(stats.net)).toBe(six(want.net))
      expect(fixed(stats.gross)).toBe(six(want.gross))
      expect(fixed(stats.fees)).toBe(six(want.fees))
    })
  }
})

describe('每日定版净值：手算金样例', () => {
  const scenario = golden.nav
  it(scenario.name, () => {
    const closes: DayClose[] = scenario.days.map((day, index) => ({ ...day, close: scenario.closes[index] }))
    const series = buildDailyNav({
      currency: 'CNY',
      initialCash: scenario.initialCash,
      start: scenario.start,
      asOf: scenario.asOf,
      yearDays: scenario.yearDays,
      instruments: [
        {
          instrument: '600000.XSHG',
          spec: { kind: 'spot', base: '600000', quote: 'CNY', tickSize: '0.01', contractSize: '1', allowShort: false },
          fills: scenario.fills as NavFill[],
          closes,
        },
      ],
      benchmark: scenario.benchmark,
    })
    const want = scenario.expect
    expect(series.points.map((point) => point.day)).toEqual(scenario.days.map((day) => day.day))
    series.points.forEach((point, index) => {
      const day = point.day
      expect(point.nav!.toFixed(), `${day} 现值`).toBe(want.nav[index])
      expect(point.settledNav!.toFixed(), `${day} 定版值`).toBe(want.settledNav[index])
      expect(
        point.corrections.map((correction) => ({
          at: correction.at,
          reasons: correction.reasons,
          fillIds: correction.fillIds,
          previous: correction.previous?.toFixed() ?? null,
          nav: correction.nav?.toFixed() ?? null,
        })),
        `${day} 冲正`,
      ).toEqual(want.corrections[index])
      const bench = want.benchReturn[index]
      if (bench === null) expect(point.benchReturn).toBeNull()
      else expect(point.benchReturn!).toBeCloseTo(bench, 10)
      const excess = want.excess[index]
      if (excess === null) expect(point.excess).toBeNull()
      else expect(point.excess!).toBeCloseTo(excess, 10)
    })
    const summary = series.summary
    expect(summary.settledDays).toBe(want.summary.settledDays)
    expect(summary.navReturn!).toBeCloseTo(want.summary.navReturn, 10)
    expect(summary.benchReturn!).toBeCloseTo(want.summary.benchReturn, 10)
    expect(summary.excess!).toBeCloseTo(want.summary.excess, 10)
    expect(summary.maxDrawdownRatio!).toBeCloseTo(want.summary.maxDrawdownRatio, 10)
    expect({
      peak: summary.maxDrawdownRange?.peak?.day ?? null,
      trough: summary.maxDrawdownRange?.trough.day,
      recovered: summary.maxDrawdownRange?.recovered?.day ?? null,
    }).toEqual(want.summary.maxDrawdownRange)
    expect(summary.annualized).toBe(want.summary.annualized)
    expect(summary.annualizedReason).toBe(want.summary.annualizedReason)
    expect(summary.correctedDays).toBe(want.summary.correctedDays)
  })
})

describe('边界', () => {
  const settle = Date.UTC(2026, 0, 5, 7, 5)
  const spec: SpecIn = {
    kind: 'linear',
    base: 'X',
    quote: 'USDT',
    tickSize: '0.1',
    contractSize: '1',
    allowShort: true,
  }
  const fill = (id: string, side: 'buy' | 'sell', price: string, extra: Partial<NavFill> = {}): NavFill => ({
    id,
    kind: 'fill',
    side,
    qty: '1',
    price,
    time: settle - 3_600_000,
    seq: Number(id.slice(1)),
    fees: [],
    ...extra,
  })
  const navOf = (fills: NavFill[]) =>
    buildDailyNav({
      currency: 'USDT',
      initialCash: '1000',
      start: settle - 86_400_000,
      asOf: settle + 3 * 86_400_000,
      instruments: [{ instrument: 'X', spec, fills, closes: [{ day: '2026-01-05', settleAt: settle, close: '110' }] }],
      benchmark: null,
    }).points[0]

  it('补记的一对成交净值没变（同价开平、无费用）：不算冲正', () => {
    const late = settle + 3_600_000
    const point = navOf([
      fill('f1', 'buy', '100', { recordedAt: late }),
      fill('f2', 'sell', '100', { recordedAt: late }),
    ])
    expect(point.corrections).toEqual([])
    expect(point.nav!.toFixed()).toBe('1000')
  })

  it('收盘后删掉的成交：记一条 removedFill 冲正，定版值不变', () => {
    const point = navOf([fill('f1', 'buy', '100', { recordedAt: settle - 3_600_000, removedAt: settle + 7_200_000 })])
    expect(point.settledNav!.toFixed()).toBe('1010')
    expect(point.nav!.toFixed()).toBe('1000')
    expect(point.corrections.map((c) => [c.at, c.reasons, c.fillIds, c.previous?.toFixed(), c.nav?.toFixed()])).toEqual(
      [[settle + 7_200_000, ['removedFill'], ['f1'], '1010', '1000']],
    )
  })

  it('最大连续亏损回合：平局断开（亏、平、亏 是 1）', () => {
    const fills: FillIn[] = [
      { id: 'a', kind: 'fill', side: 'buy', qty: '3', price: '10', time: 1, seq: 1, fees: [] },
      { id: 'b', kind: 'fill', side: 'sell', qty: '1', price: '9', time: 2, seq: 2, fees: [] },
      { id: 'c', kind: 'fill', side: 'sell', qty: '1', price: '10', time: 3, seq: 3, fees: [] },
      { id: 'd', kind: 'fill', side: 'sell', qty: '1', price: '8', time: 4, seq: 4, fees: [] },
    ]
    const stats = roundStats(fifoRounds(fills, spec, 'X', utcDay).rounds)
    expect([stats.losses, stats.breakeven, stats.maxLossStreak]).toEqual([2, 1, 1])
  })
})

describe('回合内最大浮亏', () => {
  const round = {
    direction: 'long' as const,
    qty: dec('2'),
    openPrice: dec('100'),
    closePrice: dec('110'),
    openTime: 1000,
    closeTime: 5000,
  }
  const linear = { kind: 'linear' as const, contractSize: '1' }
  it('逐笔：取持仓期间最低价，(95 − 100) × 2 = −10，占成本 −5%；不偏宽', () => {
    const hit = roundExcursion(round, linear, [
      { time: 500, high: '80', low: '80' },
      { time: 2000, high: '95', low: '95' },
      { time: 3000, high: '104', low: '104' },
      { time: 6000, high: '50', low: '50' },
    ])!
    expect([hit.mae.toFixed(), hit.maeRatio, hit.price.toFixed(), hit.time, hit.approximate]).toEqual([
      '-10',
      -0.05,
      '95',
      2000,
      false,
    ])
  })
  it('空头看高价；K 线标偏宽；从没逆行过是 0；跟持仓期间不重叠是 null', () => {
    const short = { ...round, direction: 'short' as const, closePrice: dec('90') }
    const hit = roundExcursion(short, linear, [{ time: 0, endTime: 2000, high: '103', low: '97' }])!
    expect([hit.mae.toFixed(), hit.approximate]).toEqual(['-6', true])
    expect(roundExcursion(round, linear, [{ time: 2000, high: '120', low: '120' }])!.mae.toFixed()).toBe('0')
    expect(roundExcursion(round, linear, [{ time: 9000, high: '1', low: '1' }])).toBeNull()
  })
  it('币本位：2 张 × 面值 100 × (1 ÷ 100 − 1 ÷ 80) = −0.5', () => {
    const hit = roundExcursion(round, { kind: 'inverse', contractSize: '100' }, [
      { time: 2000, high: '80', low: '80' },
    ])!
    expect(hit.mae.toFixed()).toBe('-0.5')
  })
})

describe('年化的样本门槛', () => {
  // 每天涨 1%：第 n 天净值 = 1000 × 1.01^n；满 20 个交易日才年化，年化 = 1.01^(242 × n ÷ n) − 1 = 1.01^242 − 1
  const navOf = (days: number) => {
    const settle = (index: number) => Date.UTC(2026, 0, 5 + index, 7, 5)
    const closes: DayClose[] = Array.from({ length: days }, (_, index) => ({
      day: new Date(settle(index)).toISOString().slice(0, 10),
      settleAt: settle(index),
      close: (100 * 1.01 ** (index + 1)).toFixed(10),
    }))
    return buildDailyNav({
      currency: 'CNY',
      initialCash: '1000',
      start: settle(0) - 86_400_000,
      asOf: settle(days - 1),
      yearDays: 242,
      instruments: [
        {
          instrument: 'X',
          spec: { kind: 'spot', base: 'X', quote: 'CNY', tickSize: '0.01', contractSize: '1', allowShort: false },
          fills: [
            {
              id: 'b',
              kind: 'fill',
              side: 'buy',
              qty: '10',
              price: '100',
              time: settle(0) - 86_400_000 + 1,
              seq: 1,
              fees: [],
            },
          ],
          closes,
        },
      ],
      benchmark: null,
    }).summary
  }
  it(`不到 ${NAV_MIN_ANNUALIZE_DAYS} 个交易日：年化是 null、原因 tooFewDays；累计收益照给`, () => {
    const summary = navOf(NAV_MIN_ANNUALIZE_DAYS - 1)
    expect(summary.annualized).toBeNull()
    expect(summary.annualizedReason).toBe('tooFewDays')
    expect(summary.navReturn!).toBeCloseTo(1.01 ** (NAV_MIN_ANNUALIZE_DAYS - 1) - 1, 8)
  })
  it(`满 ${NAV_MIN_ANNUALIZE_DAYS} 个交易日：按定版天数折算`, () => {
    const summary = navOf(NAV_MIN_ANNUALIZE_DAYS)
    expect(summary.annualizedReason).toBeNull()
    expect(summary.annualized!).toBeCloseTo(1.01 ** 242 - 1, 6)
  })
})
