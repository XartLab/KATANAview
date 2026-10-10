import { describe, expect, it } from 'vite-plus/test'
import { barTimeParts, formatBarTime, formatCrosshairTime, TimeMarks, timeWeight } from './time-ticks'

const utc = (text: string) => Date.parse(`${text}Z`)

describe('时间刻度分级（照 TradingView：年 > 月 > 日 > 整点 > 分钟）', () => {
  it('跨年、跨月、跨日、整点、分钟依次降级', () => {
    const w = (a: string, b: string) => timeWeight(utc(a), utc(b), 'utc')
    expect(w('2025-12-31T23:00', '2026-01-01T00:00')).toBeGreaterThan(w('2026-09-30T23:00', '2026-10-01T00:00'))
    expect(w('2026-09-30T23:00', '2026-10-01T00:00')).toBeGreaterThan(w('2026-10-05T23:00', '2026-10-06T00:00'))
    expect(w('2026-10-05T23:00', '2026-10-06T00:00')).toBeGreaterThan(w('2026-10-06T11:00', '2026-10-06T12:00'))
    expect(w('2026-10-06T11:00', '2026-10-06T12:00')).toBeGreaterThan(w('2026-10-06T12:05', '2026-10-06T12:10'))
  })

  const marksOf = (times: number[]) => {
    const marks = new TimeMarks()
    marks.sync(
      times.map((time) => ({ time })),
      'utc',
    )
    return marks
  }
  const hourly = [utc('2026-10-05T23:00'), utc('2026-10-06T00:00'), utc('2026-10-06T01:00')]

  it('标签：年写年，月写「10月」，日写「6日」，其余写时分', () => {
    expect(
      marksOf(hourly)
        .ticks(0, 2, 1)
        .map((tick) => tick.label),
    ).toEqual(['23:00', '6日', '01:00'])
  })

  it('挤不下时留级别高的', () => {
    expect(
      marksOf(hourly)
        .ticks(0, 2, 2)
        .map((tick) => tick.label),
    ).toEqual(['6日'])
  })

  const minutes = (count: number) =>
    Array.from({ length: count }, (_, index) => utc('2026-10-06T00:00') + (index - 7) * 60_000)

  it('平移时刻度不变：可见窗口挪动，两个窗口重叠部分的刻度一模一样', () => {
    const marks = marksOf(minutes(600))
    const key = (from: number, to: number) =>
      marks
        .ticks(from, to, 12)
        .filter((tick) => tick.index >= 200 && tick.index <= 300)
        .map((tick) => `${tick.index}:${tick.label}`)
    const first = key(150, 300)
    expect(first.length).toBeGreaterThan(3)
    for (const shift of [1, 2, 3, 5, 7, 11])
      expect(key(150 + shift, 300 + shift).filter((item) => Number(item.split(':')[0]) <= 300)).toEqual(
        first.filter((item) => Number(item.split(':')[0]) >= 200),
      )
  })

  it('末尾新增 K 线只补算新的，结果跟整段重算一样；往前补历史全部重算', () => {
    const all = minutes(300)
    const marks = new TimeMarks()
    marks.sync(
      all.slice(0, 250).map((time) => ({ time })),
      'utc',
    )
    marks.ticks(0, 249, 8)
    marks.sync(
      all.map((time) => ({ time })),
      'utc',
    )
    expect(marks.ticks(0, 299, 8)).toEqual(marksOf(all).ticks(0, 299, 8))
    const earlier = [utc('2026-10-05T23:00'), ...all]
    marks.sync(
      earlier.map((time) => ({ time })),
      'utc',
    )
    expect(marks.ticks(0, 300, 8)).toEqual(marksOf(earlier).ticks(0, 300, 8))
  })

  it('十字线时间：日期 + 星期 + 时分', () => {
    expect(formatCrosshairTime(utc('2026-10-06T14:35'), 'utc', false)).toBe('2026-10-06 周二 14:35')
    expect(formatCrosshairTime(utc('2026-10-06T00:00'), 'utc', true)).toBe('2026-10-06 周二')
  })

  it('一根柱的时间跟十字线标签同一个写法：日线只写日期，分钟线到分，不到一分钟的周期与非时间柱带秒', () => {
    const time = utc('2026-10-06T14:35:42')
    const at = (intervalMs: number | null) => formatBarTime(time, { timeZone: 'utc', intervalMs })
    expect(at(86_400_000)).toBe('2026-10-06 周二')
    expect(at(300_000)).toBe('2026-10-06 周二 14:35')
    expect(at(60_000)).toBe('2026-10-06 周二 14:35')
    expect(at(15_000)).toBe('2026-10-06 周二 14:35:42')
    expect(at(null)).toBe('2026-10-06 周二 14:35:42')
  })

  it('拆成日期和时刻两截的写法，接起来就是一根柱的时间那一行；日线没有时刻', () => {
    const time = utc('2026-10-06T14:35:42')
    for (const intervalMs of [86_400_000, 300_000, 60_000, 15_000, null]) {
      const options = { timeZone: 'utc' as const, intervalMs }
      const { date, clock } = barTimeParts(time, options)
      expect(clock === null ? date : `${date} ${clock}`).toBe(formatBarTime(time, options))
    }
    const at = (intervalMs: number | null) => barTimeParts(time, { timeZone: 'utc', intervalMs })
    expect(at(86_400_000)).toEqual({ date: '2026-10-06 周二', clock: null })
    expect(at(300_000)).toEqual({ date: '2026-10-06 周二', clock: '14:35' })
    expect(at(15_000)).toEqual({ date: '2026-10-06 周二', clock: '14:35:42' })
    expect(at(null)).toEqual({ date: '2026-10-06 周二', clock: '14:35:42' })
  })
})
