// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import {
  emptyOutput,
  type Plot,
  type Series,
  type Source,
  type StudyDef,
  type StudyInput,
  type StudyInputs,
  type StudyOutput,
} from './types'

// 均线家族（#846）：ATAS Technical 里的 AMA、AdaptiveRsiAverage、BWMA、BlockMA、GMMA、MMed、SZMA、SWWMA、T3、TMA、ZLEMA，
// 和 TradingView 的 Guppy / Moving Average Channel / Hamming / Multiple。参照产品闭源或没有许可证，只照公开文档与教科书公式
// 自己写：Kaufman 自适应均线（Kaufman 1995）、Tillson T3（Tillson 1998）、Ehlers 零滞后 EMA、Bill Williams 鳄鱼线（SMMA 加位移）。
// 没有逐行对 ATAS / TradingView 的实现，默认参数取各自文档里的常用值，对不上的地方在对齐表里写「待核对」。

const ORANGE = '#e85a12'
const BLUE = '#3c86d8'
const GREEN = '#3fa652'
const VIOLET = '#9a6fe0'
const AMBER = '#b5841a'
const CYAN = '#1fa3bb'
const PINK = '#d9527c'

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0

const price = (bars: readonly Bar[], kind: Source): number[] =>
  bars.map((bar) => {
    switch (kind) {
      case 'open':
        return bar.open
      case 'high':
        return bar.high
      case 'low':
        return bar.low
      case 'hl2':
        return (bar.high + bar.low) / 2
      case 'hlc3':
        return (bar.high + bar.low + bar.close) / 3
      case 'ohlc4':
        return (bar.open + bar.high + bar.low + bar.close) / 4
      default:
        return bar.close
    }
  })

const blank = (length: number): Series => new Array(length).fill(null)

/** 滑动窗口：窗口里的 length 个值交给 reduce；前 length−1 根为空。 */
function windowed(values: readonly (number | null)[], length: number, reduce: (window: number[]) => number | null) {
  const out = blank(values.length)
  for (let index = length - 1; index < values.length; index++) {
    const window = values.slice(index - length + 1, index + 1)
    if (window.some((value) => value === null)) continue
    out[index] = reduce(window as number[])
  }
  return out
}

const weighted = (window: number[], weights: readonly number[]) => {
  let sum = 0
  let total = 0
  window.forEach((value, k) => {
    sum += value * weights[k]
    total += weights[k]
  })
  return total === 0 ? null : sum / total
}

export const sma = (values: readonly (number | null)[], length: number) =>
  windowed(values, length, (window) => window.reduce((a, b) => a + b, 0) / length)

/** 以第一个值起算的 EMA（同 registry 的 ema）。 */
export function ema(values: readonly (number | null)[], length: number): Series {
  const alpha = 2 / (length + 1)
  const out = blank(values.length)
  let previous: number | null = null
  values.forEach((value, index) => {
    if (value === null) return
    previous = previous === null ? value : alpha * value + (1 - alpha) * previous
    out[index] = previous
  })
  return out
}

/** Wilder 平滑（SMMA / RMA）：前 length 个的平均做种子。 */
function smma(values: readonly number[], length: number): Series {
  const out = blank(values.length)
  let previous: number | null = null
  let sum = 0
  values.forEach((value, index) => {
    if (previous === null) {
      sum += value
      if (index === length - 1) out[index] = previous = sum / length
      return
    }
    out[index] = previous = (previous * (length - 1) + value) / length
  })
  return out
}

export const wma = (values: readonly (number | null)[], length: number) =>
  windowed(values, length, (window) =>
    weighted(
      window,
      Array.from({ length }, (_, k) => k + 1),
    ),
  )

/** 三角均线：SMA 再做 SMA，两层窗口合起来正好跨 length 根（奇数 (n+1)/2 两次，偶数 n/2 与 n/2+1，先短后长）。 */
export const trima = (values: readonly (number | null)[], length: number) =>
  sma(sma(values, Math.ceil(length / 2)), Math.floor(length / 2) + 1)

/** 零滞后 EMA：先把价格减掉滞后 (length−1)/2 根的价格再加到自己上（2p − p[lag]），再做 EMA。 */
export function zlema(values: readonly number[], length: number): Series {
  const lag = Math.floor((length - 1) / 2)
  const adjusted: Series = values.map((value, index) => (index < lag ? null : 2 * value - values[index - lag]))
  return ema(adjusted, length)
}

/** Tillson T3：六层 EMA，按体积因子 v 组合 c1·e6 + c2·e5 + c3·e4 + c4·e3。 */
export function t3(values: readonly number[], length: number, factor: number): Series {
  const v = factor
  const c1 = -(v ** 3)
  const c2 = 3 * v ** 2 + 3 * v ** 3
  const c3 = -6 * v ** 2 - 3 * v - 3 * v ** 3
  const c4 = 1 + 3 * v + v ** 3 + 3 * v ** 2
  let layer: Series = ema(values, length)
  const layers: Series[] = [layer]
  for (let k = 1; k < 6; k++) layers.push((layer = ema(layer, length)))
  return values.map((_, index) => {
    const [, , e3, e4, e5, e6] = layers.map((item) => item[index])
    return e3 === null || e4 === null || e5 === null || e6 === null ? null : c1 * e6 + c2 * e5 + c3 * e4 + c4 * e3
  })
}

/** Kaufman 自适应均线：效率比 ER = |净变化| / 路程；平滑系数在快、慢两个 EMA 系数之间按 ER 滑动再平方。 */
export function kaufman(values: readonly number[], length: number, fast: number, slow: number): Series {
  const out = blank(values.length)
  const fastAlpha = 2 / (fast + 1)
  const slowAlpha = 2 / (slow + 1)
  let previous = values[length - 1]
  for (let index = length; index < values.length; index++) {
    let path = 0
    for (let k = index - length + 1; k <= index; k++) path += Math.abs(values[k] - values[k - 1])
    const ratio = path === 0 ? 0 : Math.abs(values[index] - values[index - length]) / path
    const alpha = (ratio * (fastAlpha - slowAlpha) + slowAlpha) ** 2
    previous = previous + alpha * (values[index] - previous)
    out[index] = previous
  }
  return out
}

function wilderRsi(values: readonly number[], length: number): Series {
  const gain = values.map((value, index) => (index === 0 ? 0 : Math.max(value - values[index - 1], 0)))
  const loss = values.map((value, index) => (index === 0 ? 0 : Math.max(values[index - 1] - value, 0)))
  const up = smma(gain.slice(1), length)
  const down = smma(loss.slice(1), length)
  return [
    null,
    ...up.map((value, index) =>
      value === null || down[index] === null ? null : down[index] === 0 ? 100 : 100 - 100 / (1 + value / down[index]!),
    ),
  ]
}

/** RSI 自适应均线：平滑系数跟 RSI 离 50 的距离走（|RSI−50|/50），RSI 在两头时跟得紧，在 50 附近时慢到 slow 对应的 EMA 系数。 */
export function adaptiveRsi(values: readonly number[], rsiLength: number, slow: number): Series {
  const rsi = wilderRsi(values, rsiLength)
  const floor = 2 / (slow + 1)
  const out = blank(values.length)
  let previous: number | null = null
  values.forEach((value, index) => {
    const r = rsi[index]
    if (r === null) return
    const alpha = Math.min(1, Math.max(floor, Math.abs(r - 50) / 50))
    previous = previous === null ? value : previous + alpha * (value - previous)
    out[index] = previous
  })
  return out
}

/** 分块均线：每 length 根一块，块内取到目前为止这一块的均值（块边界从第一根起算），换块时重新起算。 */
export function blockMa(values: readonly number[], length: number): Series {
  let sum = 0
  return values.map((value, index) => {
    if (index % length === 0) sum = 0
    sum += value
    return sum / ((index % length) + 1)
  })
}

export const movingMedian = (values: readonly (number | null)[], length: number) =>
  windowed(values, length, (window) => {
    const sorted = [...window].sort((a, b) => a - b)
    const mid = sorted.length >> 1
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  })

/** 跳零简单均线：窗口里只对不等于 0 的值求平均，全是 0 时为空。 */
export const skipZerosSma = (values: readonly (number | null)[], length: number) =>
  windowed(values, length, (window) => {
    const live = window.filter((value) => value !== 0)
    return live.length === 0 ? null : live.reduce((a, b) => a + b, 0) / live.length
  })

/** 正弦加权：权重 sin(π·k/(length+1))，窗口中间的权重最大。 */
export const sineWeighted = (values: readonly (number | null)[], length: number) => {
  const weights = Array.from({ length }, (_, k) => Math.sin((Math.PI * (k + 1)) / (length + 1)))
  return windowed(values, length, (window) => weighted(window, weights))
}

/** 汉明窗加权：权重 0.54 − 0.46·cos(2πk/(length−1))。 */
export const hammingWeighted = (values: readonly (number | null)[], length: number) => {
  const weights = Array.from({ length }, (_, k) => 0.54 - 0.46 * Math.cos((2 * Math.PI * k) / Math.max(length - 1, 1)))
  return windowed(values, length, (window) => weighted(window, weights))
}

const TYPES = [
  ['sma', 'SMA'],
  ['ema', 'EMA'],
  ['wma', 'WMA'],
  ['rma', 'SMMA（Wilder）'],
] as const

function byType(type: unknown, values: readonly number[], length: number): Series {
  switch (type) {
    case 'ema':
      return ema(values, length)
    case 'wma':
      return wma(values, length)
    case 'rma':
      return smma(values, length)
    default:
      return sma(values, length)
  }
}

const int = (key: string, label: string, value: number, min = 1, max = 500): StudyInput => ({
  key,
  label,
  type: 'int',
  default: value,
  min,
  max,
})
const float = (key: string, label: string, value: number, min: number, max: number, step: number): StudyInput => ({
  key,
  label,
  type: 'float',
  default: value,
  min,
  max,
  step,
})
const src = (value: Source = 'close'): StudyInput => ({ key: 'source', label: '来源', type: 'source', default: value })
const maType: StudyInput = { key: 'type', label: '均线类型', type: 'enum', default: 'sma', options: TYPES }

const line = (key: string, title: string, values: Series, color: string, extra: Partial<Plot> = {}): Plot => ({
  key,
  title,
  kind: 'line',
  values,
  color,
  ...extra,
})
const one = (key: string, title: string, values: Series, color: string, extra: Partial<Plot> = {}): StudyOutput => ({
  ...emptyOutput(),
  plots: [line(key, title, values, color, extra)],
})
const sourceOf = (bars: readonly Bar[], inputs: StudyInputs) => price(bars, inputs.source as Source)

/** 只有 length + source 两个参数的单线均线。 */
function simple(
  id: string,
  title: string,
  short: string,
  color: string,
  compute: (values: number[], length: number) => Series,
  length = 20,
): StudyDef {
  return {
    id,
    title,
    short,
    overlay: true,
    precision: null,
    inputs: [int('length', '长度', length), src()],
    compute: (bars, inputs) => one(id, short, compute(sourceOf(bars, inputs), n(inputs, 'length') || length), color),
  }
}

const GUPPY_SHORT = [3, 5, 8, 10, 12, 15]
const GUPPY_LONG = [30, 35, 40, 45, 50, 60]
const SHORT_COLORS = ['#7bd88f', '#5bd36b', '#3fa652', '#2e8b57', '#237a4a', '#1b653d']
const LONG_COLORS = ['#ff9e9e', '#ff7a7a', '#ff5a5a', '#e04848', '#c93a3a', '#a82f2f']

const guppy = (id: string, title: string): StudyDef => ({
  id,
  title,
  short: 'GMMA',
  overlay: true,
  precision: null,
  inputs: [
    ...GUPPY_SHORT.map((value, k) => int(`short${k + 1}`, `短期 ${k + 1}`, value)),
    ...GUPPY_LONG.map((value, k) => int(`long${k + 1}`, `长期 ${k + 1}`, value)),
    src(),
  ],
  compute: (bars, inputs) => {
    const values = sourceOf(bars, inputs)
    const plots = [
      ...GUPPY_SHORT.map((_, k) =>
        line(
          `short${k + 1}`,
          `短期 ${n(inputs, `short${k + 1}`)}`,
          ema(values, n(inputs, `short${k + 1}`)),
          SHORT_COLORS[k],
        ),
      ),
      ...GUPPY_LONG.map((_, k) =>
        line(
          `long${k + 1}`,
          `长期 ${n(inputs, `long${k + 1}`)}`,
          ema(values, n(inputs, `long${k + 1}`)),
          LONG_COLORS[k],
        ),
      ),
    ]
    return { ...emptyOutput(), plots }
  },
})

export const MOVING_AVERAGE_STUDIES: readonly StudyDef[] = [
  {
    id: 'ama',
    title: '自适应均线 AMA（Kaufman）',
    short: 'AMA',
    overlay: true,
    precision: null,
    inputs: [int('length', '效率比周期', 10), int('fast', '快周期', 2), int('slow', '慢周期', 30), src()],
    compute: (bars, inputs) =>
      one(
        'ama',
        'AMA',
        kaufman(sourceOf(bars, inputs), n(inputs, 'length'), n(inputs, 'fast'), n(inputs, 'slow')),
        ORANGE,
      ),
  },
  {
    id: 'adaptive-rsi-ma',
    title: '自适应 RSI 均线',
    short: 'ARSI MA',
    overlay: true,
    precision: null,
    inputs: [int('rsiLength', 'RSI 周期', 14), int('slow', '最慢周期', 30), src()],
    compute: (bars, inputs) =>
      one('arsi', 'ARSI MA', adaptiveRsi(sourceOf(bars, inputs), n(inputs, 'rsiLength'), n(inputs, 'slow')), VIOLET),
  },
  {
    id: 'bill-williams-ma',
    title: '比尔威廉斯均线（鳄鱼线）',
    short: 'BWMA',
    overlay: true,
    precision: null,
    inputs: [
      int('jaw', '下颚周期', 13),
      int('jawShift', '下颚位移', 8, 0, 100),
      int('teeth', '牙齿周期', 8),
      int('teethShift', '牙齿位移', 5, 0, 100),
      int('lips', '嘴唇周期', 5),
      int('lipsShift', '嘴唇位移', 3, 0, 100),
      src('hl2'),
    ],
    compute: (bars, inputs) => {
      const values = sourceOf(bars, inputs)
      const mean = (key: string) => smma(values, n(inputs, key))
      return {
        ...emptyOutput(),
        plots: [
          line('jaw', '下颚', mean('jaw'), BLUE, { offset: n(inputs, 'jawShift') }),
          line('teeth', '牙齿', mean('teeth'), '#ff5a5a', { offset: n(inputs, 'teethShift') }),
          line('lips', '嘴唇', mean('lips'), GREEN, { offset: n(inputs, 'lipsShift') }),
        ],
      }
    },
  },
  {
    id: 'block-ma',
    title: '分块均线',
    short: 'BlockMA',
    overlay: true,
    precision: null,
    inputs: [int('length', '每块根数', 10), src()],
    compute: (bars, inputs) => ({
      ...emptyOutput(),
      plots: [
        {
          key: 'block',
          title: 'BlockMA',
          kind: 'step',
          values: blockMa(sourceOf(bars, inputs), n(inputs, 'length')),
          color: AMBER,
        },
      ],
    }),
  },
  guppy('gmma', '顾比均线组 GMMA'),
  simple('moving-median', '移动中位数', 'MMed', CYAN, movingMedian),
  simple('skip-zeros-sma', '跳零简单均线', 'SZMA', PINK, skipZerosSma),
  simple('sine-wave-wma', '正弦加权均线', 'SWWMA', GREEN, sineWeighted),
  {
    id: 't3',
    title: 'T3 均线',
    short: 'T3',
    overlay: true,
    precision: null,
    inputs: [int('length', '长度', 5), float('factor', '体积因子', 0.7, 0, 1, 0.05), src()],
    compute: (bars, inputs) =>
      one('t3', 'T3', t3(sourceOf(bars, inputs), n(inputs, 'length'), n(inputs, 'factor')), ORANGE),
  },
  simple('triangular-ma', '三角均线 TMA', 'TMA', BLUE, trima),
  simple('zlema', '零滞后 EMA', 'ZLEMA', VIOLET, zlema),
  {
    id: 'ma-channel',
    title: '均线通道',
    short: 'MA Channel',
    overlay: true,
    precision: null,
    inputs: [int('length', '长度', 20), maType, src()],
    compute: (bars, inputs) => {
      const length = n(inputs, 'length')
      const upper = byType(inputs.type, price(bars, 'high'), length)
      const lower = byType(inputs.type, price(bars, 'low'), length)
      return {
        ...emptyOutput(),
        plots: [
          line('upper', '上轨（最高价均线）', upper, BLUE),
          line('basis', '中线', byType(inputs.type, sourceOf(bars, inputs), length), ORANGE),
          line('lower', '下轨（最低价均线）', lower, BLUE),
        ],
        bands: [{ upper: 'upper', lower: 'lower', color: 'rgba(60,134,216,0.08)' }],
      }
    },
  },
  simple('ma-hamming', '汉明窗均线', 'MA Hamming', AMBER, hammingWeighted),
  {
    id: 'ma-multiple',
    title: '多重均线',
    short: 'MA Multiple',
    overlay: true,
    precision: null,
    inputs: [int('length1', '长度 1', 20), int('length2', '长度 2', 50), int('length3', '长度 3', 100), maType, src()],
    compute: (bars, inputs) => {
      const values = sourceOf(bars, inputs)
      const colors = [ORANGE, BLUE, GREEN]
      return {
        ...emptyOutput(),
        plots: [1, 2, 3].map((k) =>
          line(
            `ma${k}`,
            `均线 ${n(inputs, `length${k}`)}`,
            byType(inputs.type, values, n(inputs, `length${k}`)),
            colors[k - 1],
          ),
        ),
      }
    },
  },
]
