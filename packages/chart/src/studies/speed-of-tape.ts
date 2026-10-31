// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { barDelta, sides, tradeCount } from './order-flow'
import { emptyOutput, type MarkLine, type Series, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// 成交速度（照 ATAS 开源的 Technical/SpeedOfTape.cs，2026-10-09 读）：最近 sec 秒里的成交（笔数、成交量、主动买、主动卖或 Delta），
// 跨过 sec 秒的那一根时按比例折成 sec 秒的量。快过过滤线的柱：副图那根涂黄、主图 K 线涂黄（PaintBars）、在主图柱中价画一条信号线。

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0

/** ATAS 的颜色：柱青色、过滤线浅蓝（2px）、快过过滤线的黄色；信号线按 Delta 正负用涨跌色。 */
const COLORS = { pace: '#00ffff', filter: '#add8e6', fast: '#ffff00', up: '#5bd36b', down: '#ff5a5a' }

const TYPES = [
  ['ticks', 'Ticks'],
  ['volume', 'Volume'],
  ['buys', 'Buys'],
  ['sells', 'Sells'],
  ['delta', 'Delta'],
] as const

/** 一根柱上要加的那个数（ATAS 的 Candle.Ticks / Volume / Ask / Bid / Delta）。 */
function amount(bar: Bar, type: string): number {
  switch (type) {
    case 'volume':
      return bar.volume
    case 'buys':
      return sides(bar)?.[0] ?? 0
    case 'sells':
      return sides(bar)?.[1] ?? 0
    case 'delta':
      return barDelta(bar) ?? 0
    default:
      return tradeCount(bar) ?? 0
  }
}

/**
 * 每根柱：从这根往回加，柱的开始时间离这根不到 sec 秒的都加上；碰到第一根够 sec 秒的，把加好的数乘 sec ÷ 那段秒数后停（照源码，
 * 那一根自己不加；一直加到第一根都没够时不折）。过滤线默认是（这个数 × 1.5）的 period 根简单平均（不够 period 根时按已有的根数平均），
 * 关了自动过滤就是固定的 trades。Delta 模式按绝对值跟过滤线比。
 */
export function speedOfTape(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const sec = Math.max(1, n(inputs, 'sec'))
  const type = String(inputs.type)
  const period = Math.max(1, n(inputs, 'period'))
  const auto = inputs.autoFilter !== false
  const length = Math.max(1, n(inputs, 'length'))
  const width = Math.max(1, n(inputs, 'lineWidth'))
  const pace: Series = []
  const filter: Series = []
  const colors: (string | null)[] = []
  const barColors: (string | null)[] = []
  const lines: MarkLine[] = []
  const scaled: number[] = []
  let sum = 0
  bars.forEach((bar, index) => {
    let value = 0
    for (let j = index; j >= 0; j--) {
      const seconds = (bar.time - bars[j].time) / 1000
      if (seconds < sec) {
        value += amount(bars[j], type)
        continue
      }
      value = (value * sec) / seconds
      break
    }
    const filterValue = type === 'delta' ? Math.abs(value) : value
    scaled.push(filterValue * 1.5)
    sum += filterValue * 1.5
    if (scaled.length > period) sum -= scaled[scaled.length - 1 - period]
    const line = auto ? sum / Math.min(period, scaled.length) : n(inputs, 'trades')
    pace.push(value)
    filter.push(line)
    const fast = filterValue > line
    colors.push(fast ? COLORS.fast : null)
    barColors.push(fast && inputs.paintBars !== false ? COLORS.fast : null)
    if (fast && inputs.lines !== false) {
      lines.push({
        from: index,
        to: index + length,
        price: (bar.high + bar.low) / 2,
        color: (barDelta(bar) ?? 0) >= 0 ? COLORS.up : COLORS.down,
        width,
      })
    }
  })
  return {
    ...emptyOutput(),
    plots: [
      { key: 'pace', title: 'Speed', kind: 'histogram', values: pace, color: COLORS.pace, colors },
      { key: 'filter', title: 'Filter', kind: 'line', values: filter, color: COLORS.filter, width: 2 },
    ],
    marks: { lines, barColors },
  }
}

export const SPEED_OF_TAPE: StudyDef = {
  id: 'speed-of-tape',
  title: 'Speed of Tape',
  short: 'Speed of Tape',
  overlay: false,
  precision: null,
  needs: 'trades',
  inputs: [
    { key: 'type', label: 'Measure by', type: 'enum', default: 'ticks', options: TYPES },
    { key: 'sec', label: 'Time window (sec)', type: 'int', default: 15, min: 1, max: 86_400 },
    { key: 'autoFilter', label: 'Auto filter (1.5 × average)', type: 'bool', default: true },
    { key: 'period', label: 'Auto filter average bars', type: 'int', default: 10, min: 1, max: 10_000, legend: false },
    {
      key: 'trades',
      label: 'Fixed filter (when auto filter is off)',
      type: 'int',
      default: 100,
      min: 1,
      max: 1e9,
      legend: false,
    },
    { key: 'paintBars', label: 'Paint fast bars yellow', type: 'bool', default: true },
    { key: 'lines', label: 'Draw signal lines on fast bars', type: 'bool', default: true },
    { key: 'length', label: 'Signal line length (bars)', type: 'int', default: 10, min: 1, max: 10_000, legend: false },
    { key: 'lineWidth', label: 'Signal line width', type: 'int', default: 1, min: 1, max: 100, legend: false },
  ],
  compute: speedOfTape,
}
