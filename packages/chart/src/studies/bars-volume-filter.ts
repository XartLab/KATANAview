// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { barDelta, sides, tradeCount } from './order-flow'
import { emptyOutput, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// K 线量过滤（照 ATAS 开源的 Technical/BarVolumeFilter.cs，2026-10-26 读；只读了算法、默认值与界面选项，实现自己写）：
// 按一根柱的成交量 / 笔数 / Delta / 买量 / 卖量，大于等于下限（可关）且小于等于上限（可关）的柱，在主图上把 K 线涂成过滤色（PaintBars）；
// 可选再限定一天里的时间段。柱上缺这个量（没有价位明细算不出笔数、没有主动买入量算不出 Delta / 买 / 卖）时那根不涂，不拿别的量顶替。
// 默认上限 100 照 ATAS 不改；放到 BTC 上几乎整图变橙、A 股几乎不涂，所以上限的名字里提示「上下限按品种调整」（#1154）。

const MINUTE = 60_000
const DAY = 86_400_000

/** ATAS 的默认过滤色是橙色（DefaultColors.Orange）。 */
const ORANGE = '#ffa500'

const TYPES = [
  ['volume', 'Volume'],
  ['ticks', 'Trades'],
  ['delta', 'Delta'],
  ['bid', 'Bid'],
  ['ask', 'Ask'],
] as const

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0

/** 柱上要比的那个量（ATAS 的 Candle.Volume / Ticks / Delta / Bid / Ask）；柱上没有这个量是 null。 */
function measure(bar: Bar, type: string): number | null {
  switch (type) {
    case 'ticks':
      return tradeCount(bar)
    case 'delta':
      return barDelta(bar)
    case 'bid':
      return sides(bar)?.[1] ?? null
    case 'ask':
      return sides(bar)?.[0] ?? null
    default:
      return bar.volume
  }
}

/**
 * 时间段（UTC 时刻，每天一样）：开始 ≤ 结束时是每天的 [开始, 结束)，开始 > 结束时跨午夜（[开始, 次日结束)）；结束不含。
 * 柱的时间区间（从开始时刻到最后一笔的时刻，没有最后一笔就只看开始时刻）跟哪一天的时间段相交就选中（#1154）。
 * 按绝对时间逐天比，跨过 UTC 午夜的柱两边都算：时间段 00:00–06:00 时，23:30–00:30 的柱落在次日的时间段里，选中。
 * 原来只比一天里的时刻（照 ATAS：开始时刻在窗里，或最后一笔已到窗的开始），跨午夜的柱在开始 ≤ 结束的时间段里会漏掉。
 */
function inWindow(bar: Bar, start: number, end: number): boolean {
  const from = bar.time
  const to = Math.max(from, bar.lastTime ?? from)
  const length = start <= end ? end - start : DAY - start + end
  // 开始 = 结束：时间段是空的，跟什么都不相交。
  if (length === 0) return false
  // 前一天开始、跨午夜的时间段也可能盖住这根柱的开头，所以从前一天比起。
  for (let day = Math.floor(from / DAY) * DAY - DAY; day <= to; day += DAY) {
    const open = day + start
    if (from < open + length && to >= open) return true
  }
  return false
}

export function barsVolumeFilter(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const type = String(inputs.type)
  const minOn = inputs.minEnabled === true
  const maxOn = inputs.maxEnabled !== false
  const min = n(inputs, 'min')
  const max = n(inputs, 'max')
  const color = String(inputs.color)
  const windowOn = inputs.timeFilter === true
  const start = (n(inputs, 'startHour') * 60 + n(inputs, 'startMinute')) * MINUTE
  const end = (n(inputs, 'endHour') * 60 + n(inputs, 'endMinute')) * MINUTE
  const barColors = bars.map((bar) => {
    const value = measure(bar, type)
    if (value === null) return null
    if (minOn && value < min) return null
    if (maxOn && value > max) return null
    if (windowOn && !inWindow(bar, start, end)) return null
    return color
  })
  return { ...emptyOutput(), marks: { barColors } }
}

export const BARS_VOLUME_FILTER: StudyDef = {
  id: 'bars-volume-filter',
  title: "Bar's volume filter",
  short: 'Bar volume filter',
  overlay: true,
  precision: null,
  // 按成交量过滤普通 K 线就够；笔数、Delta、主动买卖要从逐笔建的柱。
  needs: (inputs) => (inputs.type === 'volume' ? undefined : 'trades'),
  inputs: [
    { key: 'type', label: 'Filter by', type: 'enum', default: 'volume', options: TYPES },
    { key: 'minEnabled', label: 'Enable minimum', type: 'bool', default: false, legend: false },
    { key: 'min', label: 'Minimum (paint if ≥ this)', type: 'float', default: 0, min: -1e12, max: 1e12, legend: false },
    { key: 'maxEnabled', label: 'Enable maximum', type: 'bool', default: true, legend: false },
    {
      key: 'max',
      label: 'Maximum (paint if ≤ this; adjust the limits per instrument)',
      type: 'float',
      default: 100,
      min: -1e12,
      max: 1e12,
      legend: false,
    },
    { key: 'color', label: 'Filter color', type: 'color', default: ORANGE, legend: false },
    { key: 'timeFilter', label: 'Enable time range (UTC)', type: 'bool', default: false, legend: false },
    { key: 'startHour', label: 'Start (hour)', type: 'int', default: 0, min: 0, max: 23, legend: false },
    { key: 'startMinute', label: 'Start (minute)', type: 'int', default: 0, min: 0, max: 59, legend: false },
    { key: 'endHour', label: 'End (hour, exclusive)', type: 'int', default: 0, min: 0, max: 23, legend: false },
    { key: 'endMinute', label: 'End (minute)', type: 'int', default: 0, min: 0, max: 59, legend: false },
  ],
  compute: barsVolumeFilter,
}
