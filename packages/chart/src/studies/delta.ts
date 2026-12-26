// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { barDelta, sessionInputs, sessionKey, sides, tradeCount } from './order-flow'
import {
  emptyOutput,
  type MarkDot,
  type Plot,
  type Series,
  type StudyDef,
  type StudyInputs,
  type StudyOutput,
} from './types'

// Delta 一族（照 ATAS 开源的 Technical/Delta.cs、CumulativeDelta.cs、BidAsk.cs、AskBidBars.cs、VolumePerTrade.cs，2026-10-09 读）：
// 都按逐笔建的柱算（主动买卖按价位加，柱内 Delta 的最高最低在柱上），没有价位明细时退回 K 线的主动买入量。

const UP = '#5bd36b'
const DOWN = '#ff5a5a'
/** ATAS Delta 的背离柱色（橙）与高低柱的中性色（灰、半透明）。 */
const DIVERGENCE = '#ffa500'
const NEUTRAL = 'rgba(128,128,128,0.5)'
const BLUE = '#3c86d8'
const ZERO = { value: 0, color: 'rgba(237,230,214,0.2)' }

/** 柱内 Delta 的最高最低（ATAS 的 MaxDelta / MinDelta）；柱上没有时按 Delta 与 0 取。 */
function extremes(bar: Bar, delta: number): [number, number] {
  return [bar.maxDelta ?? Math.max(delta, 0), bar.minDelta ?? Math.min(delta, 0)]
}

const column = (count: number) => new Array<number | null>(count).fill(null)
const out = (plots: Plot[], levels = [ZERO]): StudyOutput => ({ ...emptyOutput(), plots, levels })

/**
 * Delta（照 ATAS Delta.cs 的 OnCalculate）：默认蜡烛，开 0、收为这根的 Delta、高低为柱内 Delta 的最高最低；高低柱、柱状、美国线几种样式；
 * 取绝对值（Minimized mode）时负 Delta 也往上画、用卖方色；按 K 线方向、Delta 正负、最小 |Delta| 过滤（过滤掉的那根记 0）；
 * 背离（K 线涨、Delta 跌或反过来）可以把那根涂成橙色、在主图那根 K 线外标一个点；吸收：影线长过阈值时在影线中段画一个小块。
 */
export function delta(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const count = bars.length
  const minimized = inputs.minimized === true
  const close = column(count)
  const open = column(count)
  const high = column(count)
  const low = column(count)
  const colors: (string | null)[] = new Array(count).fill(null)
  const histogramColors: (string | null)[] = new Array(count).fill(null)
  const absorption = {
    close: column(count),
    open: column(count),
    high: column(count),
    low: column(count),
    colors: new Array<string | null>(count).fill(null),
  }
  const dots: MarkDot[] = []
  const filter = Number(inputs.filter) || 0
  const threshold = Number(inputs.absorptionValue) || 0
  for (let index = 0; index < count; index++) {
    const bar = bars[index]
    let value = barDelta(bar)
    if (value === null) continue
    let [max, min] = extremes(bar, value)
    if (max === min) {
      if (max > 0) min = 0
      else max = 0
    }
    const filtered =
      Math.abs(value) < filter ||
      (inputs.barsDirection === 'bullish' && bar.close < bar.open) ||
      (inputs.barsDirection === 'bearish' && bar.close > bar.open) ||
      (inputs.deltaType === 'negative' && value > 0) ||
      (inputs.deltaType === 'positive' && value < 0)
    if (filtered) {
      value = 0
      max = 0
      min = 0
    }
    const abs = Math.abs(value)
    if (minimized) {
      high[index] = Math.max(Math.abs(max), Math.abs(min))
      low[index] = Math.min(Math.abs(max), Math.abs(min), abs)
      // ATAS：正的开 0 收 |Delta|，负的也开 0 收 |Delta| 但用卖方色（等于 0 时开收都是 0）。
      open[index] = 0
      close[index] = abs
      colors[index] = value >= 0 ? UP : DOWN
    } else {
      open[index] = 0
      close[index] = value
      high[index] = max
      low[index] = min
    }
    histogramColors[index] = value > 0 ? UP : DOWN
    const diverges = minimized
      ? (bar.close > bar.open && value < 0) || (bar.close < bar.open && value > 0)
      : (bar.close > bar.open && close[index]! < open[index]!) || (bar.close < bar.open && close[index]! > open[index]!)
    if (diverges && inputs.divergence === true) {
      colors[index] = DIVERGENCE
      histogramColors[index] = DIVERGENCE
    }
    // 背离点（ATAS 的 Divergence dots）画在主图上：K 线涨、Delta 跌时在最高价上方 10px 一个跌色点，反过来在最低价下方一个涨色点。
    if (diverges && inputs.divergenceDots === true) {
      dots.push(
        bar.close > bar.open
          ? { index, price: bar.high, color: DOWN, size: 8, offset: -10 }
          : { index, price: bar.low, color: UP, size: 8, offset: 10 },
      )
    }
    if (inputs.absorption === true) {
      const [o, c, h, l] = [open[index]!, close[index]!, high[index]!, low[index]!]
      const upper = c > o ? h - c : h - o
      const lower = c > o ? o - l : c - l
      const tail = upper > lower && upper > threshold ? upper : lower > upper && lower > threshold ? -lower : 0
      if (tail !== 0) {
        const size = Math.abs(tail)
        const center = tail > 0 ? h - size / 2 : l + size / 2
        const half = size / 4
        absorption.open[index] = tail > 0 ? center + half : center - half
        absorption.close[index] = tail > 0 ? center - half : center + half
        absorption.high[index] = center + half * 1.2
        absorption.low[index] = center - half * 1.2
        absorption.colors[index] = tail > 0 ? DOWN : UP
      }
    }
  }
  const mode = inputs.mode
  const plots: Plot[] = []
  if (mode === 'histogram' || mode === 'highLow') {
    if (mode === 'highLow') {
      plots.push(
        { key: 'high', title: 'High', kind: 'histogram', values: high, color: NEUTRAL },
        { key: 'low', title: 'Low', kind: 'histogram', values: low, color: NEUTRAL },
      )
    }
    plots.push({ key: 'delta', title: 'Delta', kind: 'histogram', values: close, color: UP, colors: histogramColors })
  } else {
    plots.push({
      key: 'delta',
      title: 'Delta',
      kind: mode === 'bars' ? 'bars' : 'candles',
      values: close,
      color: UP,
      colors,
      ohlc: { open, high, low },
    })
  }
  if (inputs.absorption === true) {
    plots.push({
      key: 'absorption',
      title: 'Absorption',
      kind: 'candles',
      values: absorption.close,
      color: UP,
      colors: absorption.colors,
      ohlc: { open: absorption.open, high: absorption.high, low: absorption.low },
    })
  }
  return { ...out(plots), ...(dots.length > 0 ? { marks: { dots } } : {}) }
}

/**
 * 累计 Delta（照 ATAS CumulativeDelta.cs）：默认蜡烛，每根开在上一根的收、收为累计值，高低按柱内 Delta 的极值从收往两边推；
 * 会话开始时清零（也可以自定开始时间或不清零）；柱状、线两种样式按累计值的正负上色。
 * 中间缺了一段成交（gapAfter）就不知道那一段加减了多少：从缺口后面那根重新从 0 起，线也断开。
 */
export function cumulativeDelta(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const count = bars.length
  const close = column(count)
  const open = column(count)
  const high = column(count)
  const low = column(count)
  const colors: (string | null)[] = new Array(count).fill(null)
  let session = NaN
  let total = 0
  const breaks: number[] = []
  for (let index = 0; index < count; index++) {
    const bar = bars[index]
    const key = sessionKey(bar.time, inputs.session, Number(inputs.sessionStart) || 0)
    const cut = bars[index - 1]?.gapAfter === true
    if (cut) breaks.push(index)
    const fresh = key !== session || cut
    if (fresh) {
      session = key
      total = 0
    }
    const value = barDelta(bar)
    if (value === null) continue
    const [max, min] = extremes(bar, value)
    const start = total
    total += value
    // ATAS：会话第一根从 0 起，高低是 0 加柱内极值；其余的高低是收加上「极值离收盘 Delta 多远」。
    const top = fresh ? max : total + (max - value)
    const bottom = fresh ? min : total - (value - min)
    open[index] = start
    close[index] = total
    high[index] = Math.max(top, start, total)
    low[index] = Math.min(bottom, start, total)
    colors[index] = total >= 0 ? UP : DOWN
  }
  if (inputs.mode === 'bars')
    return out([{ key: 'cvd', title: 'CVD', kind: 'histogram', values: close, color: UP, colors }])
  if (inputs.mode === 'line')
    return out([{ key: 'cvd', title: 'CVD', kind: 'line', values: close, color: UP, colors, width: 2, breaks }])
  return out([{ key: 'cvd', title: 'CVD', kind: 'candles', values: close, color: UP, ohlc: { open, high, low } }])
}

/** Bid Ask（照 ATAS BidAsk.cs）：主动买（Ask）往上、主动卖（Bid）往下两组柱。 */
export function bidAsk(bars: readonly Bar[]): StudyOutput {
  const split = bars.map(sides)
  return out([
    { key: 'ask', title: 'Ask', kind: 'histogram', values: split.map((item) => item?.[0] ?? null), color: UP },
    {
      key: 'bid',
      title: 'Bid',
      kind: 'histogram',
      values: split.map((item) => (item === null ? null : -item[1])),
      color: DOWN,
    },
  ])
}

/** 买卖量差柱（照 ATAS AskBidBars.cs）：蜡烛开 0、收为 Delta、高低为柱内 Delta 的最高最低，按涨跌色。 */
export function askBidBars(bars: readonly Bar[]): StudyOutput {
  const count = bars.length
  const close = column(count)
  const open = column(count)
  const high = column(count)
  const low = column(count)
  bars.forEach((bar, index) => {
    const value = barDelta(bar)
    if (value === null) return
    const [max, min] = extremes(bar, value)
    open[index] = 0
    close[index] = value
    high[index] = max
    low[index] = min
  })
  return out([{ key: 'delta', title: 'Delta', kind: 'candles', values: close, color: UP, ohlc: { open, high, low } }])
}

/** 每笔成交量（照 ATAS VolumePerTrade.cs）：成交量 ÷ 笔数，柱状。 */
export function volumePerTrade(bars: readonly Bar[]): StudyOutput {
  const values: Series = bars.map((bar) => {
    const trades = tradeCount(bar)
    return trades ? bar.volume / trades : null
  })
  return out([{ key: 'vpt', title: 'Per trade', kind: 'histogram', values, color: BLUE }], [])
}

const MODES = { candles: 'Candles', highLow: 'High-low', histogram: 'Histogram', bars: 'OHLC bars' }

export const DELTA_STUDIES: readonly StudyDef[] = [
  {
    id: 'delta',
    title: 'Delta',
    short: 'Delta',
    overlay: false,
    precision: null,
    needs: 'trades',
    // 都是显示设置，图例上只写名字（ATAS 的 Delta 也没有参数要显示）。
    inputs: [
      { key: 'mode', label: 'Style', type: 'enum', default: 'candles', options: Object.entries(MODES), legend: false },
      { key: 'minimized', label: 'Absolute value', type: 'bool', default: false },
      {
        key: 'barsDirection',
        label: 'Bar direction',
        type: 'enum',
        default: 'any',
        options: [
          ['any', 'All'],
          ['bullish', 'Bullish only'],
          ['bearish', 'Bearish only'],
        ],
        legend: false,
      },
      {
        key: 'deltaType',
        label: 'Delta sign',
        type: 'enum',
        default: 'any',
        options: [
          ['any', 'All'],
          ['positive', 'Positive only'],
          ['negative', 'Negative only'],
        ],
        legend: false,
      },
      { key: 'filter', label: 'Minimum |Delta|', type: 'float', default: 0, min: 0, max: 1e12, step: 1, legend: false },
      { key: 'divergence', label: 'Paint divergence bars orange', type: 'bool', default: false },
      { key: 'divergenceDots', label: 'Mark divergence dots on the chart', type: 'bool', default: false },
      { key: 'absorption', label: 'Absorption dots', type: 'bool', default: false },
      {
        key: 'absorptionValue',
        label: 'Absorption threshold (wick length)',
        type: 'float',
        default: 250,
        min: 0,
        max: 1e12,
        step: 1,
        legend: false,
      },
    ],
    compute: delta,
  },
  {
    id: 'cvd',
    title: 'Cumulative Volume Delta',
    short: 'CVD',
    overlay: false,
    precision: null,
    needs: 'trades',
    inputs: [
      {
        key: 'mode',
        label: 'Style',
        type: 'enum',
        default: 'candles',
        options: [
          ['candles', 'Candles'],
          ['bars', 'Bars'],
          ['line', 'Line'],
        ],
        legend: false,
      },
      ...sessionInputs('Session reset'),
    ],
    compute: cumulativeDelta,
  },
  {
    id: 'bid-ask',
    title: 'Bid Ask',
    short: 'Bid Ask',
    overlay: false,
    precision: null,
    needs: 'trades',
    inputs: [],
    compute: bidAsk,
  },
  {
    id: 'ask-bid-volume-difference',
    title: 'Ask/Bid Volume Difference Bars',
    short: 'Ask/Bid bars',
    overlay: false,
    precision: null,
    needs: 'trades',
    inputs: [],
    compute: askBidBars,
  },
  {
    id: 'volume-per-trade',
    title: 'Volume Per Trade',
    short: 'Volume per trade',
    overlay: false,
    precision: null,
    needs: 'trades',
    inputs: [],
    compute: volumePerTrade,
  },
]
