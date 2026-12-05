// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  eventGroup,
  eventWindow,
  focusDay,
  normalizeEvents,
  toTradeDate,
  unlockTier,
  windowWeeks,
  type RawCnEvent,
} from './cn-events'
import vectors from './cn-events.vectors.json'

// 金样例（cn-events.vectors.json）：日子是 2026 年的上海交易日历（rules-cn.ts），手对过。撤掉顺延、分组、分档任一实现，这里都会红。

describe('事件日归到交易日', () => {
  it.each(vectors.tradeDate)('$note：$date → $tradeDate', ({ date, tradeDate, shifted }) => {
    expect(toTradeDate(date)).toEqual({ tradeDate, shifted })
  })
})

describe('窗口：本周一到下周日', () => {
  it.each(vectors.window)('$note', ({ anchor, from, to, fetchFrom, thisWeek, nextWeek }) => {
    expect(eventWindow(anchor)).toEqual({ from, to, fetchFrom })
    expect(windowWeeks(anchor)).toEqual({ thisWeek, nextWeek })
  })
})

describe('分组：今天、明天、本周、下周', () => {
  it.each(vectors.group)('$note', ({ anchor, tradeDate, group }) => {
    expect(eventGroup(tradeDate, anchor)).toBe(group)
  })
  it.each(vectors.focus)('看板一格：$anchor 的 $focus 是 $day', ({ anchor, focus, day }) => {
    expect(focusDay(anchor, focus as 'today' | 'next')).toBe(day)
  })
})

describe('解禁分档', () => {
  it.each(vectors.tier)('比例 $ratio → $tier', ({ ratio, tier }) => {
    expect(unlockTier(ratio)).toBe(tier)
  })
})

describe('归一', () => {
  it(vectors.normalize.note, () => {
    const rows = normalizeEvents(vectors.normalize.raw as RawCnEvent[], vectors.normalize.window)
    expect(
      rows.map(({ id, tradeDate, shifted, category, tier }) => ({ id, tradeDate, shifted, category, tier })),
    ).toEqual(vectors.normalize.rows)
    // 比例缺值的解禁：数照样在，档是空的，不当成 0。
    const missing = rows.find((row) => row.id === 'unlock:688720.XSHG:2026-12-12')!
    expect([missing.ratio, missing.value]).toEqual([null, 2311772570])
    // time 是 tradeDate 北京时间 0 点。
    expect(rows[0].time).toBe(Date.parse('2026-12-07T00:00:00+08:00'))
  })
})
