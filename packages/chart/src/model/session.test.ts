// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DAY_MS, dayBreakIndices, previousDayClose, utcDayStart } from './session'

const utc = (text: string) => Date.parse(`${text}Z`)
const bar = (text: string, close: number) => ({ time: utc(text), close })

describe('一天按 UTC 0 点切', () => {
  it('utcDayStart：落在当天 0 点，整 0 点就是自己，负时间也向下取整', () => {
    expect(utcDayStart(utc('2026-10-15T13:45'))).toBe(utc('2026-10-15T00:00'))
    expect(utcDayStart(utc('2026-10-15T00:00'))).toBe(utc('2026-10-15T00:00'))
    expect(utcDayStart(utc('2026-10-14T23:59:59'))).toBe(utc('2026-10-14T00:00'))
    expect(utcDayStart(-1)).toBe(-DAY_MS)
  })

  const hourly = [
    bar('2026-10-14T22:00', 10),
    bar('2026-10-14T23:00', 11),
    bar('2026-10-15T00:00', 12),
    bar('2026-10-15T01:00', 13),
    bar('2026-10-16T00:00', 14),
  ]

  it('dayBreakIndices：跟上一根不在同一个 UTC 日的柱；第 0 根不算；只看给的范围', () => {
    expect(dayBreakIndices(hourly, 0, 4)).toEqual([2, 4])
    expect(dayBreakIndices(hourly, 3, 4)).toEqual([4])
    expect(dayBreakIndices(hourly, 0, 1)).toEqual([])
    expect(dayBreakIndices(hourly, 0, 99)).toEqual([2, 4])
    expect(dayBreakIndices([], 0, 3)).toEqual([])
  })

  it('previousDayClose：日内周期取日界前最后一根的收盘价，当天各根读到同一个', () => {
    expect(previousDayClose(hourly, 2, 3_600_000)).toBe(11)
    expect(previousDayClose(hourly, 3, 3_600_000)).toBe(11)
    expect(previousDayClose(hourly, 4, 3_600_000)).toBe(13)
  })

  it('第一天没有昨天；非时间柱（intervalMs 为 null）按日内算；同一毫秒几根也对', () => {
    expect(previousDayClose(hourly, 0, 3_600_000)).toBeNull()
    expect(previousDayClose(hourly, 1, 3_600_000)).toBeNull()
    expect(previousDayClose(hourly, 3, null)).toBe(11)
    const tied = [
      bar('2026-10-14T23:59', 5),
      bar('2026-10-14T23:59', 6),
      bar('2026-10-15T00:00', 7),
      bar('2026-10-15T00:00', 8),
    ]
    expect(previousDayClose(tied, 3, null)).toBe(6)
  })

  it('previousDayClose：dayBars（月线、年线没有定长周期）没有昨天', () => {
    expect(previousDayClose(hourly, 3, null, true)).toBeNull()
    expect(previousDayClose(hourly, 3, null, false)).toBe(11)
  })

  it('跨周末、没有成交的日子取前面最近的一根', () => {
    const gap = [bar('2026-10-09T20:00', 100), bar('2026-10-12T08:00', 101)]
    expect(previousDayClose(gap, 1, 3_600_000)).toBe(100)
  })

  it('日线取上一根的收盘；3 日、周、月一根跨好几天，没有「昨天」', () => {
    const daily = [bar('2026-10-13T00:00', 20), bar('2026-10-14T00:00', 21), bar('2026-10-15T00:00', 22)]
    expect(previousDayClose(daily, 2, DAY_MS)).toBe(21)
    expect(previousDayClose(daily, 0, DAY_MS)).toBeNull()
    expect(previousDayClose(daily, 2, 3 * DAY_MS)).toBeNull()
    expect(previousDayClose(daily, 2, 7 * DAY_MS)).toBeNull()
  })

  it('序号不在范围里是 null', () => {
    expect(previousDayClose(hourly, 9, 3_600_000)).toBeNull()
    expect(previousDayClose([], 0, null)).toBeNull()
  })
})
