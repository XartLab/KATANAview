// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  bullLevels,
  bullOverlap,
  bullPeers,
  bullRun,
  bullTheme,
  CN_BULL_AFTER_DAYS,
  CN_BULL_WINDOWS,
  type BullDay,
  type BullInput,
  type BullSpan,
} from './cn-bull-history'
import scenario from '../scripts/cn-bull-history-scenario.json'
import vectors from './cn-bull-history.vectors.json'

// 历史牛股（#2990）的金样例与性质测试。cn-bull-history.vectors.json 由 packages/market/scripts/cn_bull_history_reference.py
// （Python 参考实现：逐对穷举，跟这里的单调队列是两种写法）读 cn-bull-history-scenario.json 跑出；这里逐位对上（toEqual，不放容差）。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_bull_history_reference.py`，再跑这个测试。

type ScenarioStock = (typeof scenario.stocks)[number]
const inputOf = (stock: ScenarioStock): BullInput => ({
  days: stock.days.map((day) => ({ ...day, prev: day.prev ?? null, percent: day.percent ?? null })),
  tickSize: stock.tickSize,
  guardUntil: stock.guardUntil,
})
const calendarIndex = new Map(scenario.calendar.map((date, at) => [date, at]))
const reasonsOf = (symbol: string): Record<string, string> =>
  (scenario.reasons as Record<string, Record<string, string>>)[symbol] ?? {}

describe('历史牛股与 Python 参考实现逐位一致（金样例）', () => {
  it.each(vectors.cases)('N = $window：每只票的一段、题材与同期对照', (expected) => {
    const archived = new Set(scenario.reasonArchive)
    const spans: BullSpan[] = []
    scenario.stocks.forEach((stock, at) => {
      const want = expected.runs[at]!
      expect(want.symbol).toBe(stock.symbol)
      const input = inputOf(stock)
      const run = bullRun(input, expected.window)
      expect(run).toEqual(want.run)
      if (!run) {
        expect(want.theme).toBeNull()
        return
      }
      const dates = input.days.slice(run.start, run.top + 1).map((day) => day.date)
      const reasons = reasonsOf(stock.symbol)
      expect(bullTheme(dates, archived, (date) => reasons[date] ?? null)).toEqual(want.theme)
      spans.push({
        symbol: stock.symbol,
        gain: run.gain,
        startIndex: calendarIndex.get(run.startDate)!,
        topIndex: calendarIndex.get(run.topDate)!,
      })
    })
    const peers = Object.fromEntries(spans.map((span) => [span.symbol, bullPeers(spans, span).map((s) => s.symbol)]))
    expect(peers).toEqual(expected.peers)
  })

  it('夹具覆盖到了要紧的形状：有不足 5 日的、有回撤为 0 的、有没有一段的、有三种题材结果', () => {
    const runs = vectors.cases.flatMap((item) => item.runs)
    expect(runs.some((item) => item.run === null)).toBe(true)
    expect(runs.some((item) => item.run && item.run.drawdown === null && item.run.afterDays < CN_BULL_AFTER_DAYS)).toBe(
      true,
    )
    expect(runs.some((item) => item.run?.drawdown === 0)).toBe(true)
    expect(runs.some((item) => (item.run?.maxStreak ?? 0) >= 3)).toBe(true)
    const notes = new Set(runs.map((item) => item.theme?.theme ?? (item.theme as { note?: string } | null)?.note))
    expect(notes).toContain('noArchive')
    expect(notes).toContain('noReason')
  })
})

describe('历史牛股的口径（手算的小例子）', () => {
  const day = (date: string, close: number, prev: number | null, extra: Partial<BullDay> = {}): BullDay => ({
    date,
    close,
    prev,
    percent: 10,
    gap: false,
    ...extra,
  })

  it('除权日用昨收参考价接上：不复权价腰斩不算跌，前复权涨幅照算', () => {
    // 10 → 11（+10%），10 送 10：参考价 5.5，收 6.05（+10%）。前复权两天涨 21%。
    const days = [day('d0', 10, 10), day('d1', 11, 10), day('d2', 6.05, 5.5)]
    const run = bullRun({ days, tickSize: 0.01, guardUntil: 0 }, 10)!
    expect([run.startDate, run.topDate, run.days]).toEqual(['d0', 'd2', 2])
    expect(run.gain).toBeCloseTo(0.21, 12)
    expect(run.limitUps).toBe(2)
    expect(run.maxStreak).toBe(2)
  })

  it('存档缺日断开：缺日之后另起一段，不跨缺日配对', () => {
    const days = [day('d0', 10, 10), day('d1', 5, 10), day('d2', 20, 19, { gap: true }), day('d3', 21, 20)]
    const run = bullRun({ days, tickSize: 0.01, guardUntil: 0 }, 10)!
    expect([run.startDate, run.topDate]).toEqual(['d2', 'd3'])
    expect(bullLevels(days).segment).toEqual([0, 0, 1, 1])
  })

  it('启动日以前的连板不算进这一段：启动日本身涨停，区间里只数之后的', () => {
    // d1 跌（最低），d2–d4 三连板；N=10 时启动日是 d1，三个板都在区间里。
    const days = [
      day('d0', 10, 10),
      day('d1', 9, 10),
      day('d2', 9.9, 9),
      day('d3', 10.89, 9.9),
      day('d4', 11.98, 10.89),
    ]
    const run = bullRun({ days, tickSize: 0.01, guardUntil: 0 }, 10)!
    expect([run.limitUps, run.maxStreak]).toEqual([3, 3])
    // N=1：只能一天一配；见顶那天是第二、三板也只数到启动日为止，最高连板是 1。
    const one = bullRun({ days, tickSize: 0.01, guardUntil: 0 }, 1)!
    expect([one.days, one.limitUps, one.maxStreak]).toEqual([1, 1, 1])
  })

  it('见顶后跌了写最大回撤，不足 5 日写 null 并给出有几天', () => {
    const rising = [10, 11, 12, 11.4, 11.8, 10.8, 11, 11.2].map((close, k, all) =>
      day(`d${k}`, close, k === 0 ? close : all[k - 1]!),
    )
    const run = bullRun({ days: rising, tickSize: 0.01, guardUntil: 0 }, 2)!
    expect([run.topDate, run.afterDays]).toEqual(['d2', 5])
    expect(run.drawdown).toBeCloseTo(10.8 / 12 - 1, 12)
    const short = bullRun({ days: rising.slice(0, 5), tickSize: 0.01, guardUntil: 0 }, 2)!
    expect([short.drawdown, short.afterDays]).toEqual([null, 2])
  })

  it('题材：没有存档写 noArchive，有存档没原因写 noReason，并列取先出现的', () => {
    expect(bullTheme(['a', 'b'], new Set(), () => 'AI')).toEqual({ theme: null, note: 'noArchive', archivedDays: 0 })
    expect(bullTheme(['a', 'b'], new Set(['b']), () => null)).toEqual({
      theme: null,
      note: 'noReason',
      archivedDays: 1,
    })
    const reasons: Record<string, string> = { a: '算力+机器人', b: '机器人+算力+算力' }
    expect(bullTheme(['a', 'b'], new Set(['a', 'b']), (date) => reasons[date] ?? null)).toEqual({
      theme: '算力',
      count: 2,
      archivedDays: 2,
    })
  })

  it('同期对照：重叠按选中那一段的长度算，不少于一半才算，自己不算', () => {
    const base = { symbol: 'A', gain: 1, startIndex: 10, topIndex: 19 }
    expect(bullOverlap(base, { symbol: 'B', gain: 1, startIndex: 15, topIndex: 40 })).toBe(0.5)
    expect(bullOverlap(base, { symbol: 'C', gain: 1, startIndex: 16, topIndex: 40 })).toBe(0.4)
    expect(bullOverlap(base, { symbol: 'D', gain: 1, startIndex: 20, topIndex: 22 })).toBe(0)
    const spans = [
      base,
      { symbol: 'B', gain: 0.3, startIndex: 15, topIndex: 40 },
      { symbol: 'C', gain: 0.9, startIndex: 16, topIndex: 40 },
      { symbol: 'E', gain: 0.8, startIndex: 0, topIndex: 30 },
    ]
    expect(bullPeers(spans, base).map((span) => span.symbol)).toEqual(['E', 'B'])
  })
})

// ---- 性质测试（fast-check）：随便造一只票的日子（含停牌、缺日、除权、昨收缺、新股窗口），结果都守住口径。 ----

type Raw = { change: number; exRights: boolean; gap: boolean; noPrev: boolean; suspendedBefore: boolean }
const rawDay: fc.Arbitrary<Raw> = fc.record({
  change: fc.integer({ min: -120, max: 120 }),
  exRights: fc.boolean(),
  gap: fc.boolean(),
  noPrev: fc.boolean(),
  suspendedBefore: fc.boolean(),
})

/** 造一只票：每一项是相对前一天的涨跌（千分比，夹在涨跌停以内），偶尔除权、缺日、昨收缺；suspendedBefore 的日子前面空出几个日历日（停牌）。 */
function build(raws: readonly Raw[], listing: boolean) {
  const days: BullDay[] = []
  /** 这只票在市场日历上的位置：停牌的日子市场照样开市，它没有行情。 */
  const marketIndex: number[] = []
  let price = 10
  let market = 0
  raws.forEach((raw, k) => {
    if (k > 0 && raw.suspendedBefore) market += 3
    const prev = raw.exRights && k > 0 ? Math.round((price / 2) * 100) / 100 : price
    const close = Math.max(0.01, Math.round(prev * (1 + raw.change / 1000) * 100) / 100)
    days.push({
      date: `m${String(market).padStart(4, '0')}`,
      close,
      prev: k === 0 || (raw.noPrev && k % 7 === 3) ? null : prev,
      percent: listing && k < 5 ? null : 10,
      gap: k > 0 && raw.gap && k % 5 === 0,
    })
    marketIndex.push(market)
    price = close
    market += 1
  })
  return { days, marketIndex, guardUntil: listing ? 5 : 0 }
}

describe('历史牛股的性质', () => {
  const property = fc.tuple(
    fc.array(rawDay, { minLength: 1, maxLength: 140 }),
    fc.boolean(),
    fc.constantFrom(...CN_BULL_WINDOWS, 1, 3),
  )

  it('涨幅为正、区间 1 到 N 个它自己的交易日、启动日不在新股窗口里、不跨缺日', () => {
    fc.assert(
      fc.property(property, ([raws, listing, window]) => {
        const { days, guardUntil } = build(raws, listing)
        const run = bullRun({ days, tickSize: 0.01, guardUntil }, window)
        if (!run) return
        expect(run.gain).toBeGreaterThan(0)
        expect(run.top - run.start).toBe(run.days)
        expect(run.days).toBeGreaterThanOrEqual(1)
        expect(run.days).toBeLessThanOrEqual(window)
        expect(run.start).toBeGreaterThanOrEqual(guardUntil)
        const { segment } = bullLevels(days)
        expect(segment[run.start]).toBe(segment[run.top])
        expect(run.limitUps).toBe(run.limitUpDates.length)
        expect(run.maxStreak).toBeLessThanOrEqual(run.limitUps)
        expect(run.limitUps).toBeLessThanOrEqual(run.days)
        if (run.drawdown !== null) expect(run.drawdown).toBeLessThanOrEqual(0)
        expect(run.afterDays).toBeLessThanOrEqual(CN_BULL_AFTER_DAYS)
      }),
      { numRuns: 300 },
    )
  })

  it('停牌日不计入 N：区间跨过停牌时，按市场日历算的跨度可以超过 N，按自己的交易日数不超过', () => {
    let crossed = 0
    fc.assert(
      fc.property(property, ([raws, listing, window]) => {
        const { days, marketIndex, guardUntil } = build(raws, listing)
        const run = bullRun({ days, tickSize: 0.01, guardUntil }, window)
        if (!run) return
        expect(run.days).toBeLessThanOrEqual(window)
        if (marketIndex[run.top]! - marketIndex[run.start]! > window) crossed += 1
      }),
      { numRuns: 300 },
    )
    // 造的数据里确实有跨停牌、市场跨度超过 N 的段，上面那条不是空过。
    expect(crossed).toBeGreaterThan(0)
  })

  it('是全局最大：同一段里任意一对 i < j、j − i ≤ N（不在新股窗口、不跨缺日）的涨幅都不超过它', () => {
    fc.assert(
      fc.property(property, ([raws, listing, window]) => {
        const { days, guardUntil } = build(raws, listing)
        const run = bullRun({ days, tickSize: 0.01, guardUntil }, window)
        const { level, segment } = bullLevels(days)
        let best = 0
        for (let j = 0; j < days.length; j++)
          for (let i = Math.max(guardUntil, j - window); i < j; i++)
            if (segment[i] === segment[j]) best = Math.max(best, level[j]! / level[i]! - 1)
        if (best <= 0) expect(run).toBeNull()
        else expect(run!.gain).toBe(best)
      }),
      { numRuns: 300 },
    )
  })
})
