// SPDX-License-Identifier: AGPL-3.0-only
import { taCore } from 'oakscriptjs'
import type { Bar } from '../model/types'
import type { MarkShape, Series } from './types'

// 交叉与背离的判定（#675，对齐表 TradingView 第 2 节 2.65、2.66、2.94）。只出「哪一根、哪个方向」，画成什么由注册表定。
//
// - 价格穿均线（TradingView 内置策略 MovingAvg Cross）：收盘价连续 confirmBars 根在均线之上的那一根做多、连续之下的那一根做空；
//   默认长度 9、confirmBars 1（TradingView 帮助页 43000599885「By default the length is set to 9」；confirmBars 的默认值
//   帮助页没写，OANDA 证券的内置策略解说写 1，2026-10-26 读）。均线是 SMA、价格是收盘价：帮助页没写，
//   照 OANDA 解说与 TradingView 内置策略的 Pine 源码习惯（待核对：没读到内置策略的原码）。
// - 双均线交叉（MovingAvg2Line Cross）：快线上穿慢线做多、下穿做空；默认快 9、慢 18（帮助页 43000599886 与 OANDA 解说，SMA 同上）。
// - RSI 背离（RSI Divergence Indicator）：RSI 的枢轴低点比上一个枢轴低点高、同时价格的低点更低是看涨背离，反过来是看跌；
//   隐藏背离是 RSI 更低、价格更高（看涨）与 RSI 更高、价格更低（看跌）。枢轴照 Pine 的 ta.pivotlow / pivothigh（左 5 根、右 5 根，
//   用 oakscriptjs 的 taCore，跟搬来的 TradingView 内置指标同一个实现），两个枢轴之间隔 5–60 根才算（Pine 的
//   _inRange(plFound[1])：上一个枢轴到这个枢轴的前一根之间的根数）。参数取自 TradingView 内置 RSI 的背离那一段
//   （../pine/vendor/standard/rsi.ts，搬自 lightweight-charts-indicators，它照 TradingView 的 Pine v6 源码写）。
//   跟它的一处不同：Pine v6 的 and 是短路的，_inRange 里的 barssince 只在左边成立的那几根算，搬来的代码照这个数「调用次数」；
//   这里按根数算两个枢轴的距离，判定更好讲清楚（短路的差别只在 RSI 相等的边界上）。
// 标记落在信号那一根：交叉是出现交叉的那一根，背离是枢轴那一根（确认要再等右边 5 根，跟 TradingView 一样往回画）。

/** 一个信号：第 index 根，向上（做多、看涨）还是向下。hidden 只用于背离。 */
export type CrossSignal = { index: number; up: boolean; hidden?: boolean }

const finite = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined && Number.isFinite(value)

/** 价格连续 confirmBars 根在均线同一侧时出一个信号（只在计数正好到 confirmBars 的那一根出，之后同一侧不重复）。 */
export function priceMaCross(prices: Series, ma: Series, confirmBars: number): CrossSignal[] {
  const out: CrossSignal[] = []
  let above = 0
  let below = 0
  for (let index = 0; index < prices.length; index++) {
    const price = prices[index]
    const average = ma[index]
    if (!finite(price) || !finite(average)) {
      above = 0
      below = 0
      continue
    }
    above = price > average ? above + 1 : 0
    below = price < average ? below + 1 : 0
    if (above === confirmBars) out.push({ index, up: true })
    if (below === confirmBars) out.push({ index, up: false })
  }
  return out
}

/** 快线上穿（前一根 ≤、这一根 >）或下穿（前一根 ≥、这一根 <）慢线，照 Pine 的 ta.crossover / crossunder。 */
export function lineCross(fast: Series, slow: Series): CrossSignal[] {
  const out: CrossSignal[] = []
  for (let index = 1; index < fast.length; index++) {
    const [f0, s0, f1, s1] = [fast[index - 1], slow[index - 1], fast[index], slow[index]]
    if (!finite(f0) || !finite(s0) || !finite(f1) || !finite(s1)) continue
    if (f0 <= s0 && f1 > s1) out.push({ index, up: true })
    if (f0 >= s0 && f1 < s1) out.push({ index, up: false })
  }
  return out
}

export type DivergenceOptions = {
  left: number
  right: number
  rangeLower: number
  rangeUpper: number
  regular: boolean
  hidden: boolean
}

/** RSI 背离：在枢轴那一根出信号。osc 是 RSI，bars 给价格的高低点。 */
export function divergences(bars: readonly Bar[], osc: Series, options: DivergenceOptions): CrossSignal[] {
  const values = osc.map((value) => (finite(value) ? value : Number.NaN))
  // 第 i 根有值 = 第 i − right 根是枢轴（右边 right 根走完才确认）。
  const lows = taCore.pivotlow(values, options.left, options.right)
  const highs = taCore.pivothigh(values, options.left, options.right)
  const out: CrossSignal[] = []
  const scan = (found: readonly number[], up: boolean) => {
    let previous: number | null = null
    for (let index = 0; index < found.length; index++) {
      if (!Number.isFinite(found[index])) continue
      const pivot = index - options.right
      if (previous !== null) {
        const gap = index - 1 - (previous + options.right)
        if (gap >= options.rangeLower && gap <= options.rangeUpper) {
          const [now, before] = [values[pivot], values[previous]]
          const price = up ? bars[pivot].low : bars[pivot].high
          const priceBefore = up ? bars[previous].low : bars[previous].high
          // 看涨：RSI 抬高、价格更低（常规）；RSI 更低、价格抬高（隐藏）。看跌反过来。
          const regular = up ? now > before && price < priceBefore : now < before && price > priceBefore
          const hidden = up ? now < before && price > priceBefore : now > before && price < priceBefore
          if (options.regular && regular) out.push({ index: pivot, up })
          if (options.hidden && hidden) out.push({ index: pivot, up, hidden: true })
        }
      }
      previous = pivot
    }
  }
  scan(lows, true)
  scan(highs, false)
  return out.sort((a, b) => a.index - b.index)
}

/** 信号画成形状标注：向上的画在低点之下，向下的画在高点之上。 */
export function signalShapes(
  signals: readonly CrossSignal[],
  shape: (signal: CrossSignal) => Omit<MarkShape, 'index' | 'position'>,
): MarkShape[] {
  return signals.map((signal) => ({ index: signal.index, position: signal.up ? 'below' : 'above', ...shape(signal) }))
}
