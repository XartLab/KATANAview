// SPDX-License-Identifier: AGPL-3.0-only
import { taCore } from 'oakscriptjs'
import type { Bar } from '../model/types'
import { decimalPlaces } from './decimals'
import { emptyOutput, type MarkLine, type MarkShape, type StudyEnv, type StudyInputs } from './types'

// 两个枢轴点指标，照 TradingView 帮助中心（2026-10-26 读）：
//
// 标准枢轴点（Pivot Points Standard，https://www.tradingview.com/support/solutions/43000521824-pivot-points-standard/）：
// 按更高一级的周期（Pivots Timeframe）分段，每段用上一段的高 H、低 L、收 C（DM 还要上一段的开 O，Woodie 要这一段的开）
// 算 P 与 R1–R5、S1–S5，在这一段上画水平线。六种算法的公式照帮助页（见 pivotLevels）。帮助页给的默认：Number of Pivots Back
// 是 15（帮助页的例子）、Use Daily-based Values 默认开；我们只有图上的 K 线，没有单独的日线数据，所以上一段的高低收按图上这一段的
// K 线算（相当于这个开关关着），图上最早那一段 K 线不全时，它后面那一段的价位也不全准。
// 帮助页没给的默认（都待核对）：算法 Traditional、周期按日（帮助页说 Auto 是 15 分钟及以下按日、15 分钟以上日以下按周、
// 日及以上按月，没说默认是不是 Auto）、标签与价格都显示、标签在左边、线宽 1、线色 #fb8c00。周期按 UTC 切（日按 UTC 日，
// 周从 UTC 周一起，月按 UTC 月）；TradingView 按交易所的交易时段切，加密货币是 UTC，别的市场可能不同（待核对）。
//
// 高低点枢轴（Pivot Points High Low，https://www.tradingview.com/support/solutions/43000589195-pivot-points-high-low/）：
// 帮助页只说「两边都是更低的高点的柱是高点枢轴，两边都是更高的低点的柱是低点枢轴」，没给参数与默认。参数照 TradingView 内置
// 脚本的 ta.pivothigh(左, 右) / ta.pivotlow（左右默认各 10、价格写在标签里，高点标签在上、低点标签在下，白底黑字；都待核对）。
// 判定用 oakscriptjs 的 ta.pivothigh / ta.pivotlow（MIT，Pine 的语义：左边可以相等，右边必须严格更低 / 更高）。

const DAY = 86_400_000
const MINUTE = 60_000

export type PivotType = 'traditional' | 'fibonacci' | 'woodie' | 'classic' | 'dm' | 'camarilla'
/** 上一段的开高低收，和这一段的开（Woodie 用）。 */
export type PivotBase = { open: number; high: number; low: number; close: number; currentOpen: number }

/** 一段的价位，按 P、R1、S1、R2、S2… 的顺序；这种算法没有的级别不给。 */
export function pivotLevels(type: PivotType, base: PivotBase): [string, number][] {
  const { open: o, high: h, low: l, close: c, currentOpen } = base
  const range = h - l
  const p = (h + l + c) / 3
  const pairs = (pivot: number, levels: [number, number][]): [string, number][] => [
    ['P', pivot],
    ...levels.flatMap(([r, s], index): [string, number][] => [
      [`R${index + 1}`, r],
      [`S${index + 1}`, s],
    ]),
  ]
  switch (type) {
    case 'traditional':
      return pairs(p, [
        [2 * p - l, 2 * p - h],
        [p + range, p - range],
        [2 * p + (h - 2 * l), 2 * p - (2 * h - l)],
        [3 * p + (h - 3 * l), 3 * p - (3 * h - l)],
        [4 * p + (h - 4 * l), 4 * p - (4 * h - l)],
      ])
    case 'fibonacci':
      return pairs(p, [
        [p + 0.382 * range, p - 0.382 * range],
        [p + 0.618 * range, p - 0.618 * range],
        [p + range, p - range],
      ])
    case 'woodie': {
      const w = (h + l + 2 * currentOpen) / 4
      const r3 = h + 2 * (w - l)
      const s3 = l - 2 * (h - w)
      return pairs(w, [
        [2 * w - l, 2 * w - h],
        [w + range, w - range],
        [r3, s3],
        [r3 + range, s3 - range],
      ])
    }
    case 'classic':
      return pairs(p, [
        [2 * p - l, 2 * p - h],
        [p + range, p - range],
        [p + 2 * range, p - 2 * range],
        [p + 3 * range, p - 3 * range],
      ])
    case 'dm': {
      const x = o === c ? h + l + 2 * c : c > o ? 2 * h + l + c : 2 * l + h + c
      return pairs(x / 4, [[x / 2 - l, x / 2 - h]])
    }
    case 'camarilla': {
      const k = 1.1 * range
      const r5 = (h / l) * c
      return pairs(p, [
        [c + k / 12, c - k / 12],
        [c + k / 6, c - k / 6],
        [c + k / 4, c - k / 4],
        [c + k / 2, c - k / 2],
        [r5, c - (r5 - c)],
      ])
    }
  }
}

export type PivotTimeframe = 'auto' | '1D' | '1W' | '1M' | '3M' | '12M'

/** 图上 K 线的周期（相邻两根的最小间隔）→ Auto 用的周期（照帮助页）。 */
function autoTimeframe(bars: readonly Bar[]): Exclude<PivotTimeframe, 'auto'> {
  let step = Infinity
  for (let index = 1; index < bars.length; index++) {
    const gap = bars[index].time - bars[index - 1].time
    if (gap > 0) step = Math.min(step, gap)
  }
  if (step <= 15 * MINUTE) return '1D'
  if (step < DAY) return '1W'
  return '1M'
}

/** 某一刻属于哪一段（UTC）：日、周（从周一起；1970-01-01 是周四）、月、季、年。 */
export function periodKey(time: number, timeframe: Exclude<PivotTimeframe, 'auto'>): number {
  const day = Math.floor(time / DAY)
  if (timeframe === '1D') return day
  if (timeframe === '1W') return Math.floor((day + 3) / 7)
  const date = new Date(time)
  const month = date.getUTCFullYear() * 12 + date.getUTCMonth()
  return timeframe === '1M' ? month : Math.floor(month / (timeframe === '3M' ? 3 : 12))
}

/** 价格按最小价位实际写出来的小数位写（0.25 写两位、0.125 写三位）；不知道最小价位时写两位。 */
function formatter(tick: number) {
  const digits = tick > 0 ? decimalPlaces(tick) : 2
  return (value: number) => value.toFixed(digits)
}

/** 标准枢轴点全部的级别（参数表里每个一个开关）。 */
export const PIVOT_LEVELS = ['P', 'R1', 'S1', 'R2', 'S2', 'R3', 'S3', 'R4', 'S4', 'R5', 'S5']

export function pivotPointsStandard(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv) {
  if (bars.length === 0) return emptyOutput()
  const chosen = String(inputs.timeframe) as PivotTimeframe
  const timeframe = chosen === 'auto' ? autoTimeframe(bars) : chosen
  // 每一段：第一根、最后一根（含）的序号。
  const periods: { from: number; to: number }[] = []
  for (let index = 0; index < bars.length; index++) {
    if (index > 0 && periodKey(bars[index].time, timeframe) === periodKey(bars[index - 1].time, timeframe)) continue
    if (periods.length > 0) periods[periods.length - 1].to = index - 1
    periods.push({ from: index, to: bars.length - 1 })
  }
  const back = Number(inputs.back) || 0
  const format = formatter(env.tick)
  const color = String(inputs.color)
  const width = Number(inputs.width) || 1
  const textSide = inputs.labelsPosition === 'right' ? 'right' : 'left'
  const lines: MarkLine[] = []
  const first = Math.max(1, periods.length - back)
  for (let k = first; k < periods.length; k++) {
    const prev = periods[k - 1]
    const { from, to } = periods[k]
    let high = -Infinity
    let low = Infinity
    for (let index = prev.from; index <= prev.to; index++) {
      high = Math.max(high, bars[index].high)
      low = Math.min(low, bars[index].low)
    }
    const base = { open: bars[prev.from].open, high, low, close: bars[prev.to].close, currentOpen: bars[from].open }
    // 画到下一段第一根（照 TradingView：相邻两段的线首尾相接）；画到本段最后一根的话，一段只有一根（日线上的日枢轴）时线只剩 1 像素
    const end = to === bars.length - 1 ? null : to + 1
    for (const [name, price] of pivotLevels(String(inputs.type) as PivotType, base)) {
      if (!inputs[`show${name}`] || !Number.isFinite(price)) continue
      const text = [inputs.showLabels ? name : '', inputs.showPrices ? `(${format(price)})` : '']
        .filter(Boolean)
        .join(' ')
      lines.push({ from, to: end, price, color, width, ...(text ? { text, textSide } : {}) })
    }
  }
  return { ...emptyOutput(), marks: { lines } }
}

export function pivotPointsHighLow(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv) {
  if (bars.length === 0) return emptyOutput()
  const format = formatter(env.tick)
  const highLeft = Number(inputs.highLeft)
  const highRight = Number(inputs.highRight)
  const lowLeft = Number(inputs.lowLeft)
  const lowRight = Number(inputs.lowRight)
  // 库在确认的那根（枢轴往后 right 根）给出枢轴价；标签画在枢轴那根上。
  const highs = taCore.pivothigh(
    bars.map((bar) => bar.high),
    highLeft,
    highRight,
  )
  const lows = taCore.pivotlow(
    bars.map((bar) => bar.low),
    lowLeft,
    lowRight,
  )
  const shapes: MarkShape[] = []
  const label = (index: number, position: 'above' | 'below', price: number, color: string, textColor: string) =>
    shapes.push({ index, position, shape: 'label', color, textColor, text: format(price) })
  for (let index = 0; index < bars.length; index++) {
    const high = highs[index]
    const low = lows[index]
    if (Number.isFinite(high))
      label(index - highRight, 'above', high, String(inputs.highLabelColor), String(inputs.highTextColor))
    if (Number.isFinite(low))
      label(index - lowRight, 'below', low, String(inputs.lowLabelColor), String(inputs.lowTextColor))
  }
  return { ...emptyOutput(), marks: { shapes } }
}
