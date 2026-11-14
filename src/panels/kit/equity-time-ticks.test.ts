// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { timeTicks } from './equity-time-ticks'

const T0 = Date.UTC(2026, 9, 8, 3)

describe('权益曲线的横轴刻度', () => {
  it('横轴刻度是时间（图表包的 TimeMarks）：整点、整分，写 时:分，跨日写日期；相邻至少隔 56px', () => {
    // 03:00 → 05:00，500px：两小时，刻度落在整点或整十五分上，文字是 时:分
    const ticks = timeTicks(T0, T0 + 2 * 3_600_000, 500, 'utc')
    expect(ticks.length).toBeGreaterThan(2)
    expect(ticks.map((tick) => tick.label)).toContain('04:00')
    for (const tick of ticks) expect(tick.label).toMatch(/^\d{2}:\d{2}$/)
    const xs = ticks.map((tick) => ((tick.time - T0) / (2 * 3_600_000)) * 500)
    for (let k = 1; k < xs.length; k++) expect(xs[k] - xs[k - 1]).toBeGreaterThanOrEqual(56 - 1e-9)
    // 跨过零点：那一格写日期，不写 00:00
    const night = timeTicks(Date.UTC(2026, 9, 8, 22), Date.UTC(2026, 9, 9, 2), 500, 'utc')
    expect(night.find((tick) => tick.time === Date.UTC(2026, 9, 9))!.label).not.toBe('00:00')
    // 按显示时区写：同一刻在 UTC+8 是 12:00
    expect(timeTicks(T0, T0 + 2 * 3_600_000, 500, 'Asia/Shanghai').map((tick) => tick.label)).toContain('12:00')
    expect(timeTicks(T0, T0, 500, 'utc')).toEqual([])
  })
})
