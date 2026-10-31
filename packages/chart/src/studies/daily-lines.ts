// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { touchAfter } from './order-flow'
import { periodKey } from './profile'
import type { MarkEdge, MarkLine, StudyDef, StudyInput, StudyInputs, StudyOutput } from './types'
import { emptyOutput } from './types'

// 日线价位（ATAS X Daily Lines、OpenMarket wrun 示例库 Key levels 的功能；只照功能，没有看或搬任何代码）：
// 前一日高低收 PDH / PDL / PDC、前一周高低 PWH / PWL、今日开盘 DO，各画成一条水平线，从那一日（周）的第一根画到那一日（周）的最后一根，
// 最新的一日（周）画到右边，线名写在线右端、价格轴上标价。日按 UTC 日切，周从 UTC 周一 00:00 起（同成交量分布的 week，profile.ts periodKey）。
// 「碰到为止」：线从起点画到价格第一次碰到它的那一根（起点那根不算），碰不到就一直画到右边。前一日（周）在 K 线里没有时不画。

type Level = { id: string; label: string; color: string; period: 'day' | 'week'; on: boolean }

const LEVELS: readonly Level[] = [
  { id: 'pdh', label: 'PDH', color: '#4f8ff7', period: 'day', on: true },
  { id: 'pdl', label: 'PDL', color: '#ff5a5a', period: 'day', on: true },
  { id: 'pdc', label: 'PDC', color: '#b0b8c4', period: 'day', on: false },
  { id: 'pwh', label: 'PWH', color: '#7aa7f9', period: 'week', on: false },
  { id: 'pwl', label: 'PWL', color: '#ff8f8f', period: 'week', on: false },
  { id: 'do', label: 'DO', color: '#ffd600', period: 'day', on: true },
]

type Span = { from: number; to: number; high: number; low: number; close: number }

/** 按 key 分段的连续 K 线：第一根、最后一根（含）的序号与这段的最高、最低、收。 */
function spans(bars: readonly Bar[], period: 'day' | 'week'): Span[] {
  const result: Span[] = []
  let key = NaN
  for (let index = 0; index < bars.length; index++) {
    const next = periodKey(bars[index].time, period, 0)
    const bar = bars[index]
    const last = result[result.length - 1]
    if (next === key && last) {
      last.to = index
      last.high = Math.max(last.high, bar.high)
      last.low = Math.min(last.low, bar.low)
      last.close = bar.close
    } else {
      key = next
      result.push({ from: index, to: index, high: bar.high, low: bar.low, close: bar.close })
    }
  }
  return result
}

const style = (value: unknown): MarkLine['dash'] => (value === 'dashed' || value === 'dotted' ? value : undefined)

export function dailyLines(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const lines: MarkLine[] = []
  const edges: MarkEdge[] = []
  if (bars.length === 0) return emptyOutput()
  const days = spans(bars, 'day')
  const weeks = spans(bars, 'week')
  const count = Number(inputs.days) || 0
  const earliest = count > 0 ? days[Math.max(0, days.length - count)].from : 0
  for (const level of LEVELS) {
    if (inputs[`${level.id}On`] !== true) continue
    const color = String(inputs[`${level.id}Color`])
    const dash = style(inputs[`${level.id}Style`])
    const draw = (from: number, end: number, price: number, latest: boolean) => {
      const touch = inputs.tillTouch === true ? touchAfter(bars, from, price) : null
      const to = inputs.tillTouch === true ? touch : end === bars.length - 1 ? null : end
      lines.push({ from, to, price, color, width: 1, dash })
      if (to === null && latest)
        edges.push({ price, color, width: 1, length: 0, text: level.label, textColor: color, axis: true })
    }
    // 周线价位按每一天各画一段，这样「只算最近几天」对三种线一样。
    for (let day = 0; day < days.length; day++) {
      const current = days[day]
      if (current.from < earliest) continue
      const end = current.to
      const latest = day === days.length - 1
      if (level.id === 'do') {
        draw(current.from, end, bars[current.from].open, latest)
      } else if (level.period === 'day') {
        const previous = days[day - 1]
        if (!previous) continue
        draw(
          current.from,
          end,
          level.id === 'pdh' ? previous.high : level.id === 'pdl' ? previous.low : previous.close,
          latest,
        )
      } else {
        const week = weeks.findIndex((span) => span.from <= current.from && span.to >= current.from)
        const previous = weeks[week - 1]
        if (!previous) continue
        draw(current.from, end, level.id === 'pwh' ? previous.high : previous.low, latest)
      }
    }
  }
  return { ...emptyOutput(), marks: { lines, edges } }
}

const levelInputs = (level: Level): StudyInput[] => [
  {
    key: `${level.id}On`,
    label: `${level.label} previous ${level.period === 'week' ? 'week' : 'day'} level`,
    type: 'bool',
    default: level.on,
    legend: false,
  },
  { key: `${level.id}Color`, label: `${level.label} color`, type: 'color', default: level.color, legend: false },
  {
    key: `${level.id}Style`,
    label: `${level.label} line style`,
    type: 'enum',
    default: 'solid',
    options: [
      ['solid', 'Solid'],
      ['dashed', 'Dashed'],
      ['dotted', 'Dotted'],
    ],
    legend: false,
  },
]

export const DAILY_LINES: StudyDef = {
  id: 'daily-lines',
  title: 'Daily Lines',
  short: 'DL',
  overlay: true,
  precision: null,
  inputs: [
    ...LEVELS.flatMap(levelInputs),
    { key: 'tillTouch', label: 'Extend until touched', type: 'bool', default: false, legend: false },
    { key: 'days', label: 'Recent days only (0 = all)', type: 'int', default: 5, min: 0, max: 1000, legend: false },
  ],
  compute: dailyLines,
}
