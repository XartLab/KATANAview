// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟条件与回放的性质测试（#3043，fast-check）与几条要点。金样例（TSP 原函数跑出的读数与上升沿）在 cn-minute-features.test.ts。
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  completedBars,
  barOpenTime,
  MINUTE_FEATURES,
  minuteFeatures,
  SESSION_CLOCKS,
  type MinuteBar,
  type MinuteDay,
} from './cn-minute-features'
import {
  conditionHits,
  holds,
  MINUTE_OPS,
  replayMinuteSignal,
  thresholdFromDisplay,
  thresholdToDisplay,
  type MinuteCondition,
  type SymbolHistory,
} from './cn-minute-replay'

const DATE = '2026-12-22'

/** 一天的分钟 K：从 240 个钟点里挑一部分（缺分钟、半天市都会出现），价按分走、开高低收自洽，量可以是 0。 */
const dayArb = fc
  .record({
    keep: fc.array(fc.boolean(), { minLength: SESSION_CLOCKS.length, maxLength: SESSION_CLOCKS.length }),
    steps: fc.array(fc.integer({ min: -6, max: 6 }), {
      minLength: SESSION_CLOCKS.length,
      maxLength: SESSION_CLOCKS.length,
    }),
    volumes: fc.array(fc.integer({ min: 0, max: 50 }), {
      minLength: SESSION_CLOCKS.length,
      maxLength: SESSION_CLOCKS.length,
    }),
    start: fc.integer({ min: 500, max: 5000 }),
    auction: fc.boolean(),
    amount: fc.boolean(),
  })
  .map(({ keep, steps, volumes, start, auction, amount }): MinuteDay => {
    let price = start
    const bars: MinuteBar[] = []
    if (auction)
      bars.push({
        clock: '09:30',
        open: start / 100,
        high: start / 100,
        low: start / 100,
        close: start / 100,
        volume: 1000,
        amount: amount ? start * 10 : null,
      })
    SESSION_CLOCKS.forEach((clock, index) => {
      const open = price
      price = Math.max(1, price + steps[index])
      if (!keep[index]) return
      const high = Math.max(open, price) + 1
      const low = Math.max(1, Math.min(open, price) - 1)
      const volume = volumes[index] * 100
      bars.push({
        clock,
        open: open / 100,
        high: high / 100,
        low: low / 100,
        close: price / 100,
        volume,
        amount: amount ? Math.round(volume * price) / 100 : null,
      })
    })
    return {
      symbol: '600000.XSHG',
      date: DATE,
      prevClose: start / 100,
      limitUp: (start * 1.1) / 100,
      limitDown: (start * 0.9) / 100,
      bars,
    }
  })

const conditionArb: fc.Arbitrary<MinuteCondition> = fc.record({
  feature: fc.constantFrom(...MINUTE_FEATURES),
  op: fc.constantFrom(...MINUTE_OPS),
  threshold: fc.double({ min: -0.1, max: 5, noNaN: true }),
})

describe('条件上升沿的性质', () => {
  it('第一根不触发；触发的那一根条件成立、前一根不成立；不会连着两根都触发', () => {
    fc.assert(
      fc.property(dayArb, conditionArb, (day, condition) => {
        const rows = minuteFeatures(day)
        const hits = conditionHits(rows, condition)
        const at = (index: number) =>
          holds(condition, rows[index][condition.feature], index > 0 ? rows[index - 1][condition.feature] : null)
        for (const hit of hits) {
          expect(hit.index).toBeGreaterThan(0)
          expect(at(hit.index)).toBe(true)
          expect(at(hit.index - 1)).toBe(false)
          expect(hit.value).toBe(rows[hit.index][condition.feature])
          expect(hit.prev).toBe(rows[hit.index - 1][condition.feature])
        }
        for (let i = 1; i < hits.length; i++) expect(hits[i].index).toBeGreaterThan(hits[i - 1].index + 1)
        // 反过来：每一次「不成立 → 成立」都记下了（漏触发也是错）。
        let rises = 0
        for (let i = 1; i < rows.length; i++) if (at(i) && !at(i - 1)) rises++
        expect(hits).toHaveLength(rises)
      }),
      { numRuns: 200 },
    )
  })

  it('读数是 null 时条件一律不成立（数据不足不误报）', () => {
    fc.assert(
      fc.property(conditionArb, fc.option(fc.double({ noNaN: true }), { nil: null }), (condition, prev) => {
        expect(holds(condition, null, prev)).toBe(false)
      }),
    )
  })
})

describe('读数的性质', () => {
  it('距日内高 ≤ 0 ≤ 距日内低；放量比只在本时段满两个窗口后才有；缺的分钟不当零量', () => {
    fc.assert(
      fc.property(dayArb, (day) => {
        const rows = minuteFeatures(day)
        const seen: [number, number] = [0, 0]
        for (const row of rows) {
          const session = row.clock >= '13:00' ? 1 : 0
          seen[session]++
          if (row.dayHighDist !== null) expect(row.dayHighDist).toBeLessThanOrEqual(0)
          if (row.dayLowDist !== null) expect(row.dayLowDist).toBeGreaterThanOrEqual(0)
          for (const n of [1, 3, 5] as const) {
            const value = row[`volRatio${n}`]
            if (seen[session] < 2 * n) expect(value).toBeNull()
            if (value !== null) expect(value).toBeGreaterThanOrEqual(0)
          }
          if (row.clock < '10:00') expect(row.open30HighDist).toBeNull()
        }
      }),
      { numRuns: 200 },
    )
  })

  it('只在走完的一分钟判：时间往后走，走完的柱只多不少，已有的读数不变（不看未来）', () => {
    fc.assert(
      fc.property(dayArb, fc.integer({ min: 0, max: 400 }), fc.integer({ min: 0, max: 400 }), (day, a, b) => {
        const t0 = barOpenTime(DATE, '09:30') + Math.min(a, b) * 60_000
        const t1 = barOpenTime(DATE, '09:30') + Math.max(a, b) * 60_000
        const early = minuteFeatures({ ...day, bars: completedBars(DATE, day.bars, t0) })
        const late = minuteFeatures({ ...day, bars: completedBars(DATE, day.bars, t1) })
        expect(late.slice(0, early.length)).toEqual(early)
      }),
      { numRuns: 150 },
    )
  })
})

describe('回放', () => {
  const day = (symbol: string, date: string, closes: number[]): MinuteDay => ({
    symbol,
    date,
    prevClose: 10,
    limitUp: 11,
    limitDown: 9,
    bars: closes.map((close, index) => ({
      clock: SESSION_CLOCKS[index],
      open: close,
      high: close,
      low: close,
      close,
      volume: 100,
      amount: close * 100,
    })),
  })
  const crossUp: MinuteCondition = { feature: 'pctVsPrevClose', op: 'crossUp', threshold: 0.02 }
  const history = (symbol: string, days: MinuteDay[], error?: string): SymbolHistory => ({
    symbol,
    name: null,
    days,
    ...(error ? { error } : {}),
  })

  it('触发列表带时刻、读数与前一根读数；上升沿不跨日：昨天收盘已成立，今天第一根也不触发', () => {
    const result = replayMinuteSignal(
      crossUp,
      [
        history('600001.XSHG', [
          day('600001.XSHG', '2026-12-21', [10, 10.1, 10.3]),
          day('600001.XSHG', '2026-12-22', [10.3, 10.31, 10.1, 10.25]),
        ]),
      ],
      ['2026-12-21', '2026-12-22'],
    )
    expect(result.triggers.map(({ date, clock }) => `${date} ${clock}`)).toEqual([
      '2026-12-21 09:33',
      '2026-12-22 09:34',
    ])
    expect(result.triggers[0]).toMatchObject({ prev: 10.1 * (1 / 10) - 1, value: 10.3 * (1 / 10) - 1 })
    expect(result.triggers[0].time).toBe(barOpenTime('2026-12-21', '09:33'))
    expect(result.symbols).toEqual([{ symbol: '600001.XSHG', name: null, hits: 2, closeOnlyHits: 0, reason: null }])
  })

  it('没触发的标的写原因；按标的 × 日写覆盖：范围外、停牌、取数出错各写各的', () => {
    const result = replayMinuteSignal(
      crossUp,
      [
        history('600001.XSHG', [day('600001.XSHG', '2026-12-22', [10, 10.05])]),
        history('600002.XSHG', [day('600002.XSHG', '2026-12-21', [10, 10.05])]),
        history('600003.XSHG', []),
        history('600004.XSHG', [], '腾讯分时回了空响应'),
      ],
      ['2026-12-18', '2026-12-21', '2026-12-22'],
    )
    expect(result.triggers).toEqual([])
    expect(result.symbols.map((one) => [one.symbol, one.reason])).toEqual([
      ['600001.XSHG', 'notMet'],
      ['600002.XSHG', 'notMet'],
      ['600003.XSHG', 'noData'],
      ['600004.XSHG', 'error'],
    ])
    const status = (symbol: string) => result.days.filter((one) => one.symbol === symbol).map((one) => one.status)
    expect(status('600001.XSHG')).toEqual(['outOfRange', 'outOfRange', 'ok'])
    expect(status('600002.XSHG')).toEqual(['outOfRange', 'ok', 'suspended'])
    expect(status('600003.XSHG')).toEqual(['outOfRange', 'outOfRange', 'outOfRange'])
    expect(status('600004.XSHG')).toEqual(['error', 'error', 'error'])
  })

  it('今天盘中只算到走完的最后一分钟（覆盖写到哪一分钟）', () => {
    const result = replayMinuteSignal(
      crossUp,
      [history('600001.XSHG', [day('600001.XSHG', '2026-12-22', [10, 10.1, 10.3])])],
      ['2026-12-22'],
      { today: '2026-12-22', upTo: '09:33' },
    )
    expect(result.days[0]).toMatchObject({ upTo: '09:33', coverage: { expected: 3, present: 3, missing: 0 } })
  })

  it('性质：每只的触发数等于触发列表里它的行数；每只每个日子一行覆盖；触发按时间排好', () => {
    fc.assert(
      fc.property(fc.array(dayArb, { minLength: 1, maxLength: 4 }), conditionArb, (days, condition) => {
        const histories = days.map((one, index) =>
          history(`60000${index}.XSHG`, [{ ...one, symbol: `60000${index}.XSHG` }]),
        )
        const result = replayMinuteSignal(condition, histories, ['2026-12-21', DATE])
        for (const one of result.symbols)
          expect(result.triggers.filter((trigger) => trigger.symbol === one.symbol)).toHaveLength(one.hits)
        expect(result.days).toHaveLength(histories.length * 2)
        for (let i = 1; i < result.triggers.length; i++)
          expect(result.triggers[i].time).toBeGreaterThanOrEqual(result.triggers[i - 1].time)
      }),
      { numRuns: 100 },
    )
  })
})

describe('阈值的显示单位', () => {
  it('比例按百分数写（2 是 2%），放量比与价不换', () => {
    expect(thresholdFromDisplay('pctVsPrevClose', 2)).toBe(0.02)
    expect(thresholdToDisplay('pctVsPrevClose', 0.02)).toBe(2)
    expect(thresholdFromDisplay('volRatio1', 3)).toBe(3)
    expect(thresholdFromDisplay('vwap', 10.5)).toBe(10.5)
  })
})
