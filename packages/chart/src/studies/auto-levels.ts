// SPDX-License-Identifier: AGPL-3.0-only
import { ZigZag, type ZigZagPivot } from 'oakscriptjs'
import type { Bar } from '../model/types'
import { rma, source } from './moving-averages'
import { calculate as keyLevels } from './pine/vendor/standard/auto-key-levels'
import { emptyOutput, type MarkEdge, type MarkLine, type Source, type StudyInputs, type StudyOutput } from './types'

// 自动画线类的四个 TradingView 内置指标（#677，对齐表第 2 节 2.8、2.9、2.10、2.114）。
//
// - 自动斐波那契回撤（Auto Fib Retracement，帮助页 43000585089，2026-10-26 读）：输入是 Deviation（「价格要偏离上一个
//   枢轴多少才算新枢轴」的倍数）、Depth（最少看几根）、Extend lines、Reverse、Prices、Levels。帮助页没写算法与默认值；
//   这里照 TradingView 内置脚本的写法（用 TradingView 的 ZigZag 库找枢轴，每根把偏离阈值设成 ATR(10) ÷ 收盘 × 100 × Deviation，
//   在最后一段（上一个枢轴 → 最后一个枢轴）上画层级；Depth 10、Deviation 3；0 在最后一个枢轴、1 在上一个枢轴，Reverse 对调），
//   都是待核对：内置脚本的原码这次没读到。ZigZag 用 oakscriptjs 的 ZigZag（它照 TradingView ZigZag 库 v8 写，
//   跟搬来的 Zig Zag 指标同一个实现）。
// - 自动斐波那契扩展（Auto Fib Extension，帮助页 43000612397）：同一套枢轴的最后三个点 p1 → p2 → p3，照趋势斐波扩展画
//   p3 + (p2 − p1) × 层级。帮助页只写了「算法自己选点」，三点怎么选同上待核对。
// - 自动关键价位（Auto Key Levels）：用搬来的 lightweight-charts-indicators 的近似（最近 maxLevels 个确认的枢轴高低点，
//   高点是阻力、低点是支撑，往右画到图边）。TradingView 的选位与合并规则没公开，这一点它的文件头写了。
// - 可见区均价（Visible Average Price，帮助页 43000678766）：看得见的柱的来源价（默认收盘，待核对）的平均，一条横线，
//   价格轴上标出价格；平移缩放后重算。

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const
export const FIB_EXTRA = [1.618, 2.618, 3.618, 4.236] as const
// TradingView 斐波工具的默认配色（待核对：取自它的画图工具默认样式，不是这个指标的设置页）
const FIB_COLORS: Record<string, string> = {
  '0': '#787b86',
  '0.236': '#f23645',
  '0.382': '#ff9800',
  '0.5': '#4caf50',
  '0.618': '#089981',
  '0.786': '#00bcd4',
  '1': '#787b86',
  '1.618': '#2962ff',
  '2.618': '#f23645',
  '3.618': '#9c27b0',
  '4.236': '#e91e63',
}
const AVERAGE_COLOR = '#ff9800'

const n = (inputs: StudyInputs, key: string) => Number(inputs[key])

/** 按 TradingView 内置自动斐波的写法找枢轴：每根先把偏离阈值设成 ATR(10) ÷ 收盘 × 100 × deviation，再喂这一根。 */
export function fibPivots(bars: readonly Bar[], depth: number, deviation: number): ZigZagPivot[] {
  const tr = bars.map((bar, index) => {
    const previous = bars[index - 1]
    return previous
      ? Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close))
      : bar.high - bar.low
  })
  const atr = rma(tr, 10)
  const engine = new ZigZag({ depth, devThreshold: 0, extendLast: false })
  bars.forEach((bar, index) => {
    const value = atr[index]
    engine.settings.devThreshold = value === null || bar.close === 0 ? 0 : (value / bar.close) * 100 * deviation
    engine.update({ ...bar }, index)
  })
  return engine.pivots
}

const levelsOf = (inputs: StudyInputs) => [...FIB_LEVELS, ...FIB_EXTRA.filter((level) => inputs[`level${level}`])]

/** 一组斐波层级画成横线，右边写「层级（价格）」。 */
function fibMarks(
  levels: readonly number[],
  price: (level: number) => number,
  from: number,
  inputs: StudyInputs,
): StudyOutput {
  const lines: MarkLine[] = []
  const edges: MarkEdge[] = []
  for (const level of levels) {
    const value = price(level)
    const color = FIB_COLORS[String(level)] ?? '#787b86'
    lines.push({ from: inputs.extendLeft ? 0 : from, to: null, price: value, color, width: 1 })
    const text = [inputs.showLevels ? String(level) : '', inputs.showPrices ? `(${value.toFixed(2)})` : '']
      .filter(Boolean)
      .join(' ')
    if (text) edges.push({ price: value, color, width: 0, length: 0, text, textColor: color })
  }
  return { ...emptyOutput(), marks: { lines, edges } }
}

export function autoFibRetracement(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const last = fibPivots(bars, n(inputs, 'depth'), n(inputs, 'deviation')).at(-1)
  if (!last) return emptyOutput()
  // 0 在最后一个枢轴，1 在上一个枢轴；Reverse 对调
  const [zero, one] = inputs.reverse ? [last.start, last.end] : [last.end, last.start]
  return fibMarks(
    levelsOf(inputs),
    (level) => zero.price + (one.price - zero.price) * level,
    last.start.barIndex,
    inputs,
  )
}

export function autoFibExtension(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const pivots = fibPivots(bars, n(inputs, 'depth'), n(inputs, 'deviation'))
  const [previous, last] = pivots.slice(-2)
  if (!previous || !last) return emptyOutput()
  // 趋势斐波扩展：p1 → p2 是要量的那一段，从 p3 起按层级往外量；Reverse 把方向倒过来
  const [p1, p2, p3] = [previous.start, previous.end, last.end]
  const sign = inputs.reverse ? -1 : 1
  return fibMarks(levelsOf(inputs), (level) => p3.price + sign * (p2.price - p1.price) * level, p3.barIndex, inputs)
}

export function autoKeyLevels(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const { lines } = keyLevels(bars as Bar[], {
    pivotLength: n(inputs, 'pivotLength'),
    maxLevels: n(inputs, 'maxLevels'),
  })
  const index = new Map(bars.map((bar, i) => [bar.time, i]))
  return {
    ...emptyOutput(),
    marks: {
      lines: lines.map((line) => ({
        from: index.get(line.time1) ?? 0,
        to: null,
        price: line.price1,
        color: line.color ?? '#787b86',
        width: 1,
      })),
      edges: lines.map((line) => ({
        price: line.price1,
        color: line.color ?? '#787b86',
        width: 0,
        length: 0,
        axis: true,
      })),
    },
  }
}

export function visibleAveragePrice(
  bars: readonly Bar[],
  inputs: StudyInputs,
  visible: { from: number; to: number } | null,
): StudyOutput {
  if (!visible || bars.length === 0) return emptyOutput()
  const from = Math.max(0, visible.from)
  const to = Math.min(bars.length - 1, visible.to)
  if (to < from) return emptyOutput()
  const values = source(bars, inputs.source as Source).slice(from, to + 1)
  const average = values.reduce((sum, value) => sum + value, 0) / values.length
  return {
    ...emptyOutput(),
    marks: {
      lines: [
        {
          from,
          to: to === bars.length - 1 ? null : to,
          price: average,
          color: AVERAGE_COLOR,
          width: n(inputs, 'width'),
        },
      ],
      edges: inputs.priceLine ? [{ price: average, color: AVERAGE_COLOR, width: 0, length: 0, axis: true }] : [],
    },
  }
}
