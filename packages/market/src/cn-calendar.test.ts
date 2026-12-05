// SPDX-License-Identifier: AGPL-3.0-only
// A 股事件日历的纯计算（#2711）：金样例 cn-calendar.vectors.json 是手写的（每一行的去留、归到哪个交易日、排第几都在样例里写死），
// 覆盖休市日（09-25..27、10-01..07）、周六开的股东大会、没有公告日的种类、公告日晚于事件日、坏日期与重复行。
import { describe, expect, it } from 'vite-plus/test'
import {
  calendarEvent,
  calendarMissing,
  calendarMissingNote,
  calendarRow,
  categoryCounts,
  groupByTradingDay,
  LARGE_UNLOCK_PERCENT,
  nextDayOf,
  parseCalendarRows,
  pickCategories,
  priorityOf,
  tradingDayOf,
  unlockFloatRatio,
  visibleAt,
  watchedEvents,
  weekOf,
  weeksIn,
} from './cn-calendar'
import { CN_CALENDAR } from './wire/cn/calendar'
import vectors from './cn-calendar.vectors.json'

const watched = new Set(vectors.watched)
const live = parseCalendarRows(vectors.rows)
const ids = (events: readonly { id: string }[]) => events.map((event) => event.id)

describe('A 股事件日历（金样例）', () => {
  it('归一：坏日期、重复的行跳过，公告日晚于事件日的当作没有公告日', () => {
    expect(live).toHaveLength(vectors.live.count)
    expect(live.find((event) => event.symbol === '600002.XSHG')).toBeUndefined()
    expect(live.find((event) => event.name === 'Payer again')).toBeUndefined()
    expect(live.find((event) => event.symbol === '309790.XSHE')?.noticeDate).toBeNull()
  })

  it('解禁占流通比由股数与解禁前流通股本算，别的种类是 null', () => {
    for (const [id, ratio] of Object.entries(vectors.live.ratios))
      expect(live.find((event) => event.id === id)?.floatRatio).toBeCloseTo(ratio, 9)
    expect(live.filter((event) => event.kind !== 'unlock').every((event) => event.floatRatio === null)).toBe(true)
    expect(unlockFloatRatio(1, 0)).toBeNull()
    expect(unlockFloatRatio(null, 10)).toBeNull()
    expect(unlockFloatRatio(0, 10)).toBe(0)
  })

  it('实时：按交易日分组，休市日的事件归到下一个交易日，组内自选、大比例解禁在前', () => {
    const groups = groupByTradingDay(live, watched)
    expect(groups.map((group) => ({ day: group.day, ids: ids(group.events) }))).toEqual(vectors.live.groups)
    for (const event of live)
      expect(priorityOf(event, watched)).toBe((vectors.live.priorities as Record<string, string>)[event.id] ?? null)
  })

  it('往日回放（PIT）：只留站在那天已公告的；没有公告日的只留事件日不晚于那天的', () => {
    const visible = visibleAt(live, vectors.asOf)
    expect(new Set(ids(visible))).toEqual(new Set(vectors.replay.visible))
    expect(groupByTradingDay(visible, watched).map((group) => ({ day: group.day, ids: ids(group.events) }))).toEqual(
      vectors.replay.groups,
    )
    expect(categoryCounts(visible)).toEqual(vectors.replay.counts)
    expect(ids(watchedEvents(visible, watched))).toEqual(vectors.replay.watched)
  })

  it('PIT 按公告日不按事件日：公告日在回放日之后的事件，哪怕事件日也在之后，也不出现', () => {
    const earnings = live.find((event) => event.kind === 'earnings')!
    expect(visibleAt([earnings], '2026-09-24')).toEqual([])
    expect(visibleAt([earnings], '2026-09-25')).toEqual([earnings])
    const record = live.find((event) => event.kind === 'dividendRecord')!
    // 事件日 09-28 在回放日之后，公告日 09-21 在之前：看得到（按事件日过滤就会漏掉它）。
    expect(visibleAt([record], '2026-09-21')).toEqual([record])
    expect(visibleAt([record], '2026-09-20')).toEqual([])
  })

  it('次日是下一个交易日，周与周视图的翻页', () => {
    expect(nextDayOf(vectors.asOf)).toBe(vectors.nextDay)
    expect(tradingDayOf('2026-09-26')).toBe('2026-09-28')
    expect(tradingDayOf('2026-09-24')).toBe('2026-09-24')
    expect(weekOf(vectors.asOf)).toEqual(vectors.week)
    expect(weekOf('2026-09-27')).toEqual(vectors.week)
    expect(weeksIn(vectors.weeks.from, vectors.weeks.to)).toEqual(vectors.weeks.mondays)
  })

  it('类别筛选：不选是全部，选了只留那几类', () => {
    expect(pickCategories(live, [])).toHaveLength(live.length)
    expect(new Set(pickCategories(live, ['dividend', 'suspension']).map((event) => event.category))).toEqual(
      new Set(['dividend', 'suspension']),
    )
  })

  it('出表的行与数据集字段一一对应，读回来不变', () => {
    const rows = live.map(calendarRow)
    expect(Object.keys(rows[0]!)).toEqual(CN_CALENDAR.fields.map((field) => field.name))
    expect(parseCalendarRows(rows)).toEqual(live)
  })

  it('大比例解禁的阈值卡在边上：等于阈值算，差一点不算', () => {
    const at = (ratio: number) =>
      calendarEvent({
        kind: 'unlock',
        eventDate: '2026-09-28',
        noticeDate: null,
        symbol: '600003.XSHG',
        name: 'Edge',
        detail: null,
        shares: ratio,
        amount: null,
        floatShares: 100,
        price: null,
      })!
    expect(priorityOf(at(LARGE_UNLOCK_PERCENT), new Set())).toBe('large')
    expect(priorityOf(at(LARGE_UNLOCK_PERCENT - 0.01), new Set())).toBeNull()
  })

  it('没取到的类别写进 incomplete 再读回来；别的句子与认不出的类别不算', () => {
    const note = [
      calendarMissingNote(['unlock'], 'lock-up expiries unavailable: timeout; retry'),
      '3 rows with unreadable dates skipped',
      calendarMissingNote(['ipoSubscribe', 'ipoListing'], 'IPOs unavailable: 502'),
    ].join('; ')
    expect(calendarMissing(note)).toEqual(['unlock', 'ipoSubscribe', 'ipoListing'])
    expect(calendarMissing('missing categories [bogus]: x')).toEqual([])
    expect(calendarMissing(undefined)).toEqual([])
  })
})
