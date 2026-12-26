// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { formatMonthDayMinute } from '../../../time/format'
import type { SeriesCoverage } from './trade-series'

// 数据源存着的逐笔覆盖到哪儿，写成给人看的话（#1786）：图表、All Prices、市场统计用同一套说法。

/** 一段时长：「25 分钟」「3.5 小时」「2 天」。 */
export function spanText(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 60) return t`${plural(minutes, { other: '# 分钟' })}`
  const hours = Math.round(minutes / 6) / 10
  if (hours < 48) return t`${plural(hours, { other: '# 小时' })}`
  const days = Math.round(hours / 2.4) / 10
  return t`${plural(days, { other: '# 天' })}`
}

export function recordedNotes(coverage: SeriesCoverage, now: number): string[] {
  const notes: string[] = []
  if (coverage.hole) {
    const from = formatMonthDayMinute(coverage.hole.from)
    const to = formatMonthDayMinute(coverage.hole.to)
    notes.push(t`正在补 ${from} 到 ${to} 的逐笔成交，补完自动画上`)
  } else if (coverage.filling)
    notes.push(
      coverage.from === null
        ? t`正在补逐笔成交…`
        : t`逐笔成交已补到 ${spanText(now - coverage.from)}前，还在后台往回补`,
    )
  else if (coverage.ended && coverage.from !== null)
    notes.push(t`${formatMonthDayMinute(coverage.from)} 以前的逐笔成交没有存`)
  // 缺得多时只说最近的一段和一共几段，免得盖住图。
  const last = coverage.lost.at(-1)
  if (last) {
    const from = formatMonthDayMinute(last.from)
    const to = formatMonthDayMinute(last.to)
    const count = coverage.lost.length
    notes.push(
      count === 1
        ? t`${from} 到 ${to} 的成交没录到，补不回来，这一段不画`
        : t`有 ${count} 段成交没录到，补不回来，最近一段是 ${from} 到 ${to}`,
    )
  }
  return notes
}
