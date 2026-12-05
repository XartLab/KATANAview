// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { categoryCounts, groupByTradingDay, parseCalendarRows, priorityOf } from '../cn-calendar'
import { isSimCnCalendar, querySimCnCalendar, simCnCalendarSpecs } from './cn-calendar'

// 2026-09-24（周四）20:00 北京时间；09-25..27 休市，次日是 09-28。
const clock = { now: () => Date.parse('2026-09-24T12:00:00Z') }

describe('模拟 A 股事件日历', () => {
  it('登记的是 cn.calendar；同一时刻取两次逐项相等', async () => {
    expect(simCnCalendarSpecs().map((spec) => spec.id)).toEqual(['cn.calendar'])
    expect(isSimCnCalendar('cn.calendar')).toBe(true)
    expect(await querySimCnCalendar(clock, {})).toEqual(await querySimCnCalendar(clock, {}))
  })

  it('七类都有；次日一天几十条解禁，自选的那条占流通 18%，有超长名与 *ST', async () => {
    const events = parseCalendarRows((await querySimCnCalendar(clock, {})).rows)
    expect(Object.values(categoryCounts(events)).every((count) => count > 0)).toBe(true)
    const next = groupByTradingDay(events, new Set(['605990.XSHG'])).find((group) => group.day === '2026-09-28')!
    expect(next.events.filter((event) => event.kind === 'unlock').length).toBeGreaterThanOrEqual(30)
    const top = next.events[0]!
    expect([top.symbol, priorityOf(top, new Set(['605990.XSHG']))]).toEqual(['605990.XSHG', 'watched'])
    expect(top.floatRatio).toBeCloseTo(18, 9)
    expect(events.some((event) => event.name.length >= 16)).toBe(true)
    expect(events.some((event) => event.name.startsWith('*ST'))).toBe(true)
  })

  it('往日回放：没有公告日的只剩当天的，公告日在之后的预约披露不出', async () => {
    const monday = { now: () => Date.parse('2026-09-21T12:00:00Z') }
    const live = parseCalendarRows((await querySimCnCalendar(monday, { date: '2026-09-21' })).rows)
    const later = { now: () => Date.parse('2026-09-30T12:00:00Z') }
    const replay = parseCalendarRows((await querySimCnCalendar(later, { date: '2026-09-21' })).rows)
    expect(live.length).toBeGreaterThan(replay.length)
    const counts = categoryCounts(replay)
    expect([counts.unlock, counts.ipoSubscribe, counts.ipoListing]).toEqual([0, 0, 0])
    expect(counts.earnings).toBe(2)
    expect(replay.every((event) => (event.noticeDate ?? event.eventDate) <= '2026-09-21')).toBe(true)
  })

  it('参数不对报错', async () => {
    await expect(querySimCnCalendar(clock, { days: 99 })).rejects.toThrow(/参数不对/)
  })
})
