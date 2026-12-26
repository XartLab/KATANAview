// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkedCount, curveOf, figuresOf, freshSpans, overlapOf, verdictOf, type Figures } from './proof-model'

const MINUTE = 60_000
const base = { from: 100 * MINUTE, to: 109 * MINUTE }

describe('换一段再验', () => {
  it('前后两段跟原段一样长、挨着、不重叠；后面还没有这么多收了盘的就没有', () => {
    const { earlier, later } = freshSpans(base, [base], 'M1', 119 * MINUTE)
    expect(earlier).toEqual({ from: 90 * MINUTE, to: 99 * MINUTE })
    expect(later).toEqual({ from: 110 * MINUTE, to: 119 * MINUTE })
    expect(freshSpans(base, [base], 'M1', 118 * MINUTE).later).toBeNull()
    expect(freshSpans({ from: 0, to: 9 * MINUTE }, [], 'M1', 0).earlier).toBeNull()
  })

  it('以前挑参数用过的也算：跳到更早的一段', () => {
    const older = { from: 85 * MINUTE, to: 95 * MINUTE }
    const { earlier } = freshSpans(base, [older, base], 'M1', 0)
    expect(earlier).toEqual({ from: 75 * MINUTE, to: 84 * MINUTE })
    expect(overlapOf(earlier!, [older, base])).toBeNull()
    expect(overlapOf({ from: 95 * MINUTE, to: 99 * MINUTE }, [older, base])).toBe(older)
  })

  it('读数跟报告同一口径：收益含没平的，笔数和每笔平均只数平了的', () => {
    const trades = [
      { pnl: 30, open: false, commission: 1, entryBar: 0, exitBar: 1 },
      { pnl: -10, open: false, commission: 1, entryBar: 1, exitBar: 2 },
      { pnl: 5, open: true, commission: 1, entryBar: 2, exitBar: null },
    ] as never
    const day = 86_400_000
    const figures = figuresOf(
      { trades, equity: [1000, 1030, 1020, 1025], fills: [] },
      [0, day, 2 * day, 3 * day],
      1000,
      [],
    )
    expect(figures).toMatchObject({ profit: 25, returnRate: 0.025, trades: 2, avgTrade: 10, drawdown: -10, days: 4 })
    expect(figures.daily).toBeCloseTo(0.025 / 4)
  })

  it('只有工作日的日线：最后一根前面隔着周末，也只算一天，两段一样长', () => {
    const DAY = 86_400_000
    const days = (from: number, to: number) => {
      const times: number[] = []
      for (let time = from; time <= to; time += DAY) if (new Date(time).getUTCDay() % 6 !== 0) times.push(time)
      return figuresOf({ trades: [], equity: times.map(() => 1000), fills: [] }, times, 1000, []).days
    }
    expect(days(Date.UTC(2025, 0, 6), Date.UTC(2025, 6, 7))).toBe(183)
    expect(days(Date.UTC(2025, 6, 8), Date.UTC(2026, 0, 6))).toBe(183)
  })

  it('由赚变亏、笔数太少、原来就亏分开说；长短不同按每天比', () => {
    const of = (change: Partial<Figures>) => ({ profit: 100, daily: 0.01, trades: 50, ...change }) as Figures
    expect(verdictOf(of({}), of({ profit: -1 }))).toEqual({ kind: 'lost' })
    expect(verdictOf(of({}), of({ trades: 0 }))).toEqual({ kind: 'none' })
    expect(verdictOf(of({}), of({ trades: 29 }))).toEqual({ kind: 'few' })
    expect(verdictOf(of({ profit: -1 }), of({}))).toEqual({ kind: 'lossBefore' })
    expect(verdictOf(of({}), of({ profit: 400, daily: 0.004 }))).toEqual({ kind: 'worse', keep: 0.4 })
    expect(verdictOf(of({}), of({ daily: 0.02 }))).toEqual({ kind: 'held', keep: 2 })
  })

  it('同一段拿几组参数验过就数几组', () => {
    const checked = ['a', 'b', 'b'].map((combo) => ({ ...base, combo }))
    expect(checkedCount(base, { spans: [], checked })).toBe(2)
  })

  it('曲线抽稀后，最高、最低和头尾都还在', () => {
    const equity = Array.from({ length: 5000 }, (_, at) => 1000 + (at === 1234 ? -500 : at === 4321 ? 700 : at % 7))
    const curve = curveOf(
      equity,
      equity.map((_, at) => at),
      1000,
    )
    expect(curve.length).toBeLessThan(300)
    const values = curve.map((point) => point.value)
    expect([Math.min(...values), Math.max(...values)]).toEqual([-0.5, 0.7])
    expect([curve[0]!.time, curve.at(-1)!.time]).toEqual([0, 4999])
  })
})
