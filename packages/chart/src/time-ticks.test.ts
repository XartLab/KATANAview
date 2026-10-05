import { describe, expect, it } from 'vitest'
import { formatCrosshairTime, pickTimeTicks, timeWeight } from './time-ticks'

const utc = (text: string) => Date.parse(`${text}Z`)

describe('时间刻度分级（照 TradingView：年 > 月 > 日 > 整点 > 分钟）', () => {
  it('跨年、跨月、跨日、整点、分钟依次降级', () => {
    const w = (a: string, b: string) => timeWeight(utc(a), utc(b), 'utc')
    expect(w('2025-12-31T23:00', '2026-01-01T00:00')).toBeGreaterThan(w('2026-09-30T23:00', '2026-10-01T00:00'))
    expect(w('2026-09-30T23:00', '2026-10-01T00:00')).toBeGreaterThan(w('2026-10-05T23:00', '2026-10-06T00:00'))
    expect(w('2026-10-05T23:00', '2026-10-06T00:00')).toBeGreaterThan(w('2026-10-06T11:00', '2026-10-06T12:00'))
    expect(w('2026-10-06T11:00', '2026-10-06T12:00')).toBeGreaterThan(w('2026-10-06T12:05', '2026-10-06T12:10'))
  })

  it('标签：年写年，月写「10月」，日写「6日」，其余写时分', () => {
    const times = [utc('2026-10-05T23:00'), utc('2026-10-06T00:00'), utc('2026-10-06T01:00')]
    const ticks = pickTimeTicks(times.map((time, index) => ({ index, time, x: index * 200 })), 'utc', 60)
    expect(ticks.map((tick) => tick.label)).toEqual(['23:00', '6日', '01:00'])
  })

  it('挤不下时留级别高的', () => {
    const times = [utc('2026-10-05T23:00'), utc('2026-10-06T00:00'), utc('2026-10-06T01:00')]
    const ticks = pickTimeTicks(times.map((time, index) => ({ index, time, x: index * 30 })), 'utc', 60)
    expect(ticks.map((tick) => tick.label)).toEqual(['6日'])
  })

  it('十字线时间：日期 + 星期 + 时分', () => {
    expect(formatCrosshairTime(utc('2026-10-06T14:35'), 'utc', false)).toBe('2026-10-06 周二 14:35')
    expect(formatCrosshairTime(utc('2026-10-06T00:00'), 'utc', true)).toBe('2026-10-06 周二')
  })
})
