// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'
import { localClock, rulesFor } from '@katanaview/market/rules'

// 一天的分时横轴（#2236 多股分时里先写的，#2985 个股预览也要，挪到 kit 共用）：按交易所规则的连续竞价与收盘集合竞价排一天，
// 午休不占宽（A 股 9:30–11:30、13:00–15:00 共 240 分钟）；交易所没有规则的（加密货币）是整个 UTC 日。
// 出处同多股分时：面板里已有的「分时」预设（panels/chart/intraday/intraday-preset.ts）的横轴口径。

/** 一天的横轴：交易所当地时区里连续竞价与收盘集合竞价的几段（一天里的分钟数，含起点不含终点，相邻的并成一段）。 */
export type Axis = { timeZone: string; spans: readonly (readonly [number, number])[] }

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))

/** 品种的横轴；交易所没有规则（加密货币）的整个 UTC 日。A 股是 9:30–11:30、13:00–15:00 共 240 分钟，午休不占宽。 */
export function axisOf(instrument: Instrument, time: number): Axis {
  const rules = rulesFor(instrument, time)
  if (!rules) return { timeZone: 'UTC', spans: [[0, 1440]] }
  const spans: (readonly [number, number])[] = []
  for (const span of rules.sessions) {
    if (span.phase !== 'continuous' && span.phase !== 'close_auction') continue
    const from = minutesOf(span.from)
    const to = minutesOf(span.to)
    const last = spans[spans.length - 1]
    if (last && last[1] === from) spans[spans.length - 1] = [last[0], to]
    else spans.push([from, to])
  }
  return { timeZone: rules.timeZone, spans: spans.length > 0 ? spans : [[0, 1440]] }
}

export const axisMinutes = (axis: Axis): number => axis.spans.reduce((sum, [from, to]) => sum + (to - from), 0)

/** 这一分钟在横轴上的位置（0 到 1，一根 K 线占一分钟的宽度的起点）；不在任何一段里是 null。 */
export function positionOf(axis: Axis, time: number): number | null {
  const minute = minutesOf(localClock(time, axis.timeZone).clock)
  let before = 0
  for (const [from, to] of axis.spans) {
    if (minute >= from && minute < to) return (before + minute - from) / axisMinutes(axis)
    before += to - from
  }
  return null
}

export type IntradayPoint = { x: number; close: number }

/**
 * 最新一根 K 线所在的那一天里，落在横轴上的 K 线的收盘价（周末、盘前看的是上一个交易日）。没有 K 线是 null。
 * 一根 K 线在横轴上占一格：线画在每格的中点，所以 x 是位置加半格。
 */
export function intradayPoints(
  bars: readonly Bar[],
  instrument: Instrument,
): { date: string; points: IntradayPoint[] } | null {
  const latest = bars[bars.length - 1]
  if (!latest) return null
  const axis = axisOf(instrument, latest.time)
  const date = localClock(latest.time, axis.timeZone).date
  const half = 0.5 / axisMinutes(axis)
  const points: IntradayPoint[] = []
  for (const bar of bars) {
    if (localClock(bar.time, axis.timeZone).date !== date) continue
    const at = positionOf(axis, bar.time)
    if (at !== null) points.push({ x: at + half, close: bar.close })
  }
  return { date, points }
}
