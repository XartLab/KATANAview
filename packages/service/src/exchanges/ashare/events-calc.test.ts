// SPDX-License-Identifier: AGPL-3.0-only
// 事件日历金样例（events.vectors.json，2026 年上海交易日历手对过）：顺延、分档、分组、归一在 data-engine，窗口与周视图的交易日在 market 的 cn-events.ts。
import { readFileSync } from 'node:fs'
import { ashareEvents, hasNativeEngine, type AshareRawEvent } from '@katanaview/data-engine'
import { eventWindow, focusDay, tradingDaysBetween, windowWeeks } from '@katanaview/market/cn-events'
import { describe, expect, it } from 'vite-plus/test'
import { eventRows } from './events.ts'

type Vectors = {
  tradeDate: { note: string; date: string; tradeDate: string; shifted: boolean }[]
  window: {
    note: string
    anchor: string
    from: string
    to: string
    fetchFrom: string
    thisWeek: string[]
    nextWeek: string[]
  }[]
  group: { note: string; anchor: string; tradeDate: string; group: string }[]
  focus: { anchor: string; focus: string; day: string }[]
  tier: { ratio: number | null; tier: string | null }[]
  normalize: {
    note: string
    window: { from: string; to: string }
    raw: AshareRawEvent[]
    rows: Record<string, unknown>[]
  }
}
const vectors = JSON.parse(readFileSync(new URL('./events.vectors.json', import.meta.url), 'utf8')) as Vectors
const DAYS = tradingDaysBetween('2026-01-01', '2027-03-01')
const one = (
  event: Partial<AshareRawEvent>,
  anchor = '2026-12-08',
  window = { from: '2026-01-01', to: '2027-01-31' },
) =>
  ashareEvents(
    [{ kind: 'unlock', symbol: 'X', name: 'X', source: 's', date: '2026-12-08', ...event }],
    DAYS,
    window,
    anchor,
  )[0]

describe('窗口与周视图的交易日', () => {
  it.each(vectors.window)('$note', ({ anchor, from, to, fetchFrom, thisWeek, nextWeek }) => {
    expect(eventWindow(anchor)).toEqual({ from, to, fetchFrom })
    expect(windowWeeks(anchor)).toEqual({ thisWeek, nextWeek })
  })
  it.each(vectors.focus)('看板一格：$anchor 的 $focus 是 $day', ({ anchor, focus, day }) => {
    expect(focusDay(anchor, focus as 'today' | 'next')).toBe(day)
  })
})

describe.skipIf(!hasNativeEngine())('事件归一（原生模块）', () => {
  it.each(vectors.tradeDate)('$note：$date → $tradeDate', ({ date, tradeDate, shifted }) => {
    expect(one({ date })).toMatchObject({ tradeDate, shifted })
  })
  it.each(vectors.group)('分组：$note', ({ anchor, tradeDate, group }) => {
    expect(one({ date: tradeDate }, anchor).group).toBe(group)
  })
  it.each(vectors.tier)('解禁分档：比例 $ratio → $tier', ({ ratio, tier }) => {
    expect(one({ ratio }).tier ?? null).toBe(tier)
  })
  it(vectors.normalize.note, () => {
    const rows = ashareEvents(vectors.normalize.raw, DAYS, vectors.normalize.window, '2026-12-08')
    expect(
      rows.map(({ id, tradeDate, shifted, category, tier }) => ({
        id,
        tradeDate,
        shifted,
        category,
        tier: tier ?? null,
      })),
    ).toEqual(vectors.normalize.rows)
    const table = eventRows(vectors.normalize.raw as never, '2026-12-08')
    const missing = table.find((row) => row.id === 'unlock:688720.XSHG:2026-12-12')!
    expect([missing.ratio, missing.value]).toEqual([null, 2311772570])
    expect(table[0]!.time).toBe(Date.parse('2026-12-07T00:00:00+08:00'))
  })
})
