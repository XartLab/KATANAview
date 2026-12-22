// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  barContaining,
  barStep,
  latestWindow,
  logicalAtTime,
  rangeToTimes,
  timeAtLogical,
  timesToRange,
} from './group-sync'

const MIN = 60_000
/** 从 start 起每 step 毫秒一根，共 count 根。 */
const series = (start: number, step: number, count: number) =>
  Array.from({ length: count }, (_, k) => ({ time: start + k * step }))
const T0 = Date.UTC(2026, 9, 8, 10)

describe('时刻 → 柱', () => {
  const m1 = series(T0, MIN, 60) // 10:00 – 10:59
  const m5 = series(T0, 5 * MIN, 12) // 10:00 – 10:55

  it('同一周期：正好是柱的开盘时间就是那一根', () => {
    expect(barContaining(m1, T0 + 7 * MIN, MIN)).toBe(7)
    expect(barContaining(m5, T0 + 10 * MIN, 5 * MIN)).toBe(2)
  })

  it('周期不同：落到包含那一刻的柱（1 分钟图的 10:03 在 5 分钟图的 10:00 那根）', () => {
    expect(barContaining(m5, T0 + 3 * MIN, 5 * MIN)).toBe(0)
    expect(barContaining(m5, T0 + 4 * MIN + 59_000, 5 * MIN)).toBe(0)
    expect(barContaining(m5, T0 + 5 * MIN, 5 * MIN)).toBe(1)
    expect(barContaining(m5, T0 + 58 * MIN, 5 * MIN)).toBe(11)
    // 反过来：5 分钟图的 10:05 在 1 分钟图上正好是 10:05 那根。
    expect(barContaining(m1, T0 + 5 * MIN, MIN)).toBe(5)
  })

  it('那一刻没有柱：早于第一根、晚于最后一根收盘', () => {
    expect(barContaining(m5, T0 - MIN, 5 * MIN)).toBe(-1)
    expect(barContaining(m5, T0 + 60 * MIN, 5 * MIN)).toBe(-1)
    expect(barContaining(m5, T0 + 61 * MIN, 5 * MIN)).toBe(-1)
    expect(barContaining([], T0, MIN)).toBe(-1)
  })

  it('定长周期的柱之间有空档（午休、隔夜）：落在空档里没有柱', () => {
    const session = [...series(T0, 5 * MIN, 3), ...series(T0 + 3 * 60 * MIN, 5 * MIN, 3)]
    expect(barContaining(session, T0 + 12 * MIN, 5 * MIN)).toBe(2)
    expect(barContaining(session, T0 + 90 * MIN, 5 * MIN)).toBe(-1)
    expect(barContaining(session, T0 + 3 * 60 * MIN + MIN, 5 * MIN)).toBe(3)
  })

  it('没有定长周期（非时间柱、月线）：占到下一根开盘，最后一根占一个估出来的间隔', () => {
    const irregular = [{ time: T0 }, { time: T0 + 40_000 }, { time: T0 + 100_000 }, { time: T0 + 130_000 }]
    expect(barContaining(irregular, T0 + 39_000, null)).toBe(0)
    expect(barContaining(irregular, T0 + 99_000, null)).toBe(1)
    expect(barContaining(irregular, T0 + 130_000 + 10_000, null)).toBe(3)
    // 最后一根之后隔了好几个间隔就不算它的。
    expect(barContaining(irregular, T0 + 130_000 + 600_000, null)).toBe(-1)
  })

  it('同一时间开了几根（非时间柱）：落到其中最后一根', () => {
    const same = [{ time: T0 }, { time: T0 }, { time: T0 + 1000 }]
    expect(barContaining(same, T0, null)).toBe(1)
  })
})

describe('一根的时间', () => {
  it('定长周期直接用；没有就取最近几根间隔的中位数；估不出是 0', () => {
    expect(barStep(series(T0, MIN, 5), 5 * MIN)).toBe(5 * MIN)
    // 一次隔夜的大空档不拉偏中位数。
    const withGap = [...series(T0, MIN, 10), ...series(T0 + 20 * 60 * MIN, MIN, 10)]
    expect(barStep(withGap, null)).toBe(MIN)
    expect(barStep(series(T0, MIN, 1), null)).toBe(0)
    expect(barStep([], null)).toBe(0)
  })
})

describe('逻辑序号 ↔ 时刻', () => {
  const bars = series(T0, 5 * MIN, 12)
  const step = 5 * MIN

  it('柱心就是开盘时间，两柱之间线性插值，两头按一根的时间外推', () => {
    expect(timeAtLogical(bars, 3, step)).toBe(T0 + 15 * MIN)
    expect(timeAtLogical(bars, 3.5, step)).toBe(T0 + 17.5 * MIN)
    expect(timeAtLogical(bars, -2, step)).toBe(T0 - 10 * MIN)
    expect(timeAtLogical(bars, 13.5, step)).toBe(T0 + 11 * 5 * MIN + 2.5 * step)
  })

  it('互为反函数（含两头外推和有空档的数据）', () => {
    const gapped = [...series(T0, 5 * MIN, 3), ...series(T0 + 3 * 60 * MIN, 5 * MIN, 3)]
    for (const data of [bars, gapped])
      for (const logical of [-3.25, 0, 0.4, 1.5, 2.999, 3, 4.75, data.length - 1, data.length + 2.5])
        expect(logicalAtTime(data, timeAtLogical(data, logical, step), step)).toBeCloseTo(logical, 9)
  })
})

describe('可见时间范围跨周期', () => {
  const m1 = series(T0, MIN, 120)
  const m5 = series(T0, 5 * MIN, 24)

  it('1 分钟图的范围换到 5 分钟图：左右边缘落在同一时刻', () => {
    const times = rangeToTimes(m1, MIN, { from: 29.5, to: 89.5 })!
    expect(times).toEqual({ from: T0 + 29.5 * MIN, to: T0 + 89.5 * MIN })
    const range = timesToRange(m5, 5 * MIN, times)!
    expect(timeAtLogical(m5, range.from, 5 * MIN)).toBeCloseTo(times.from, 3)
    expect(timeAtLogical(m5, range.to, 5 * MIN)).toBeCloseTo(times.to, 3)
    // 同样 60 分钟，5 分钟图只有 12 根的宽。
    expect(range.to - range.from).toBeCloseTo(12, 9)
  })

  it('同一周期来回一趟不变（不会一次次拨偏）', () => {
    const range = { from: 10.25, to: 70.75 }
    const times = rangeToTimes(m1, MIN, range)!
    const back = timesToRange(m1, MIN, times)!
    expect(back.from).toBeCloseTo(range.from, 9)
    expect(back.to).toBeCloseTo(range.to, 9)
  })

  it('范围伸到最新一根之后（右边留白）也对得上', () => {
    const times = rangeToTimes(m1, MIN, { from: 100, to: 125 })!
    expect(times.to).toBe(T0 + 125 * MIN)
    const range = timesToRange(m5, 5 * MIN, times)!
    expect(range.to).toBeCloseTo(25, 9)
  })

  it('没有柱、估不出一根的时间、范围不成立时是 null', () => {
    expect(rangeToTimes([], MIN, { from: 0, to: 10 })).toBeNull()
    expect(rangeToTimes(series(T0, MIN, 1), null, { from: 0, to: 10 })).toBeNull()
    expect(timesToRange([], MIN, { from: T0, to: T0 + MIN })).toBeNull()
    expect(timesToRange(m5, 5 * MIN, { from: T0 + MIN, to: T0 + MIN })).toBeNull()
  })
})

describe('多股对比开页的时间窗（#3005）', () => {
  it('最新一根右对齐、看最近 N 根、右边留空；不够 N 根从第一根起；没有柱是 null', () => {
    expect(latestWindow(500, 120, 5)).toEqual({ from: 379.5, to: 504.5 })
    expect(latestWindow(50, 120, 5)).toEqual({ from: -0.5, to: 54.5 })
    expect(latestWindow(0, 120, 5)).toBeNull()
  })
})
