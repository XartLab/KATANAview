// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  bandsAt,
  expectationOf,
  futuresOf,
  outlookOf,
  pastDays,
  pastOf,
  spanOf,
  standingOf,
  startLimit,
  startQuantity,
} from './prospect-model'

const DAY = 86_400_000
const start = Date.UTC(2026, 0, 1, 4)
const trade = (day: number, pnl: number, maxDrawdown = 0, quantity = 1) => ({
  pnl,
  maxDrawdown,
  quantity,
  exitTime: start + day * DAY,
  open: false,
})
const whole = (from: number, to: number) => ({ from, to, days: Math.ceil((to - from) / DAY) + 1 })
const mixed = Array.from({ length: 40 }, (_, day) => trade(day, day % 4 === 3 ? -5 : 2, 1))
const past = pastOf(mixed, whole(start, start + 40 * DAY))

describe('回测里的每一天', () => {
  it('按北京时间切天，浮亏算进当天', () => {
    const late = Date.UTC(2026, 0, 1, 15, 59)
    const steps = [late, late + 120_000].map((exitTime) => ({ ...trade(0, 3, 7), exitTime }))
    expect(pastDays(pastOf(steps, whole(late, late + DAY))).map((day) => day.low)).toEqual([-7, -7])
  })
  it('同一天第二笔的浮亏从第一笔的结果往下算', () => {
    expect(pastDays(pastOf([trade(0, -4), trade(0.1, 1, 3)], whole(start, start + DAY)))[0]!.low).toBe(-7)
  })
  it('按一份数量算，没平的不算', () => {
    const { steps } = pastOf([trade(0, 10, 4, 2), { ...trade(1, 9), open: true }], whole(start, start + DAY))
    expect(steps).toEqual([{ time: start, pnl: 5, low: -2 }])
  })
})

describe('可能的未来', () => {
  const futures = futuresOf(past)!
  it('笔数太少不画', () => expect(futuresOf(pastOf(mixed.slice(0, 9), whole(start, start + 9 * DAY)))).toBeNull())
  it('同一份回测每次一样', () => expect(futuresOf(past)!.totals).toEqual(futures.totals))
  it('每天一笔时，三十天正好三十笔', () => {
    const flat = futuresOf(
      pastOf(
        Array.from({ length: 20 }, (_, day) => trade(day, 1)),
        whole(start, start + 20 * DAY),
      ),
    )!
    expect(outlookOf(flat, 2, 100).median).toBe(60)
  })
  it('抽出来的平均每天赚的跟回测一样', () => {
    const ends = futures.totals.filter((_, index) => index % futures.days === futures.days - 1)
    const mean = ends.reduce((sum, value) => sum + value, 0) / futures.paths
    expect(Math.abs(mean - 30 * 0.25)).toBeLessThan(1.5)
  })
  it('上限收紧，停机的只多不少', () => {
    const shares = [100, 10, 6, 5, 1].map((limit) => outlookOf(futures, 1, limit).stopShare)
    expect(shares).toEqual([...shares].sort((a, b) => a - b))
    expect(shares[0]).toBe(0)
    expect(shares[4]).toBe(1)
  })
  it('停在碰线那一刻，之后不再动', () => {
    const view = outlookOf(futures, 1, 5)
    const path = view.stopped.findIndex((day) => day > 0 && day < 20)
    const day = view.stopped[path]!
    const at = (index: number) => view.totals[path * futures.days + index]!
    expect(at(day)).toBeCloseTo(at(day - 1) - 5)
    expect(at(29)).toBe(at(day))
  })
  it('停机不平仓：碰线那天亏穿上限的，按亏穿的算', () => {
    const { stopped, totals } = outlookOf(futures, 1, 1)
    const path = stopped.findIndex((day, path) => day < futures.days && futures.totals[path * futures.days + day]! < -1)
    const at = path * futures.days + stopped[path]!
    expect(futures.totals[at]!).toBeLessThan(-1)
    expect(totals[at]).toBeLessThanOrEqual(futures.totals[at]!)
  })
  it('数量和上限一起翻倍，停机的不变，钱翻倍', () => {
    const one = outlookOf(futures, 1, 5)
    const two = outlookOf(futures, 2, 10)
    expect(two.stopped).toEqual(one.stopped)
    expect(two.median).toBeCloseTo(one.median * 2)
  })
  it('存下的范围接在零点上，真实走势能分出好坏', () => {
    const view = outlookOf(futures, 1, 100)
    const expectation = expectationOf(past, view, 1)
    expect(expectation.past.at(-1)).toEqual({ day: 0, total: 0 })
    expect(expectation.past.length).toBeLessThanOrEqual(80)
    expect(bandsAt(expectation, 0)).toEqual([0, 0, 0, 0, 0])
    expect(bandsAt(expectation, 0.5)[0]).toBeCloseTo(view.bands[0]![0]! / 2)
    expect(bandsAt(expectation, 99)[4]).toBeCloseTo(view.bands[4]![29]!)
    expect([-1e9, view.median, 1e9].map((total) => standingOf(expectation, 30, total))).toEqual([
      'under',
      'within',
      'over',
    ])
  })
})

it('A 股日内：每个交易日一笔，推出来也是每个交易日一笔', () => {
  const open = Date.UTC(2026, 0, 5, 1, 30)
  const days = Array.from({ length: 42 }, (_, day) => day).filter((day) => day % 7 < 5)
  // 五分钟线，一天 48 根。
  const bars = days.flatMap((day) => Array.from({ length: 48 }, (_, bar) => open + day * DAY + bar * 300_000))
  const span = spanOf(bars, 300_000)
  expect(span.days).toBe(30)
  const trades = days.map((day) => ({ ...trade(0, -10), exitTime: open + day * DAY + 3_600_000 }))
  const future = futuresOf(pastOf(trades, span))!
  // 一天最多一笔，单日亏不到 25。
  expect(Math.min(...future.lows)).toBe(-10)
  expect(outlookOf(future, 1, 25).stopShare).toBe(0)
  // 三十个自然日约二十二个交易日。
  const median = outlookOf(future, 1, 25).median
  expect(median).toBeLessThanOrEqual(-200)
  expect(median).toBeGreaterThanOrEqual(-230)
})

describe('起手的数', () => {
  it('上限是最坏一天的一倍半', () => expect(startLimit(past, 2)).toBe(15))
  it('从没亏过就不替人填', () => expect(startLimit(pastOf([trade(0, 1)], whole(start, start + DAY)), 1)).toBeNull())
  it('数量按步长往下取', () => expect(startQuantity([trade(0, 1, 0, 0.0178)], 0.01)).toBe(0.01))
  it('不够一步就取一步', () => expect(startQuantity([trade(0, 1, 0, 0.004)], 0.01)).toBe(0.01))
})
