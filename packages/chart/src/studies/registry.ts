// SPDX-License-Identifier: AGPL-3.0-only
import { IndicatorsSync } from '@ixjb94/indicators'
import type { Bar } from '../model/types'
import { CLUSTER_STATISTICS } from './cluster-statistics'
import { CLUSTER_STUDIES } from './clusters'
import { DELTA_STUDIES } from './delta'
import { DELTA_TURNAROUND } from './delta-turnaround'
import { INITIAL_BALANCE } from './initial-balance'
import { PINE_STUDIES } from './pine'
import { SPEED_OF_TAPE } from './speed-of-tape'
import { VOLUME_PROFILE_STUDIES } from './volume-profile'
import {
  emptyOutput,
  type Plot,
  type Series,
  type Source,
  type StudyDef,
  type StudyEnv,
  type StudyInput,
  type StudyInputs,
  type StudyOutput,
} from './types'

// 内置指标。常用技术指标的计算交给开源的 @ixjb94/indicators（MIT，Tulip Indicators 的 TS 移植）；
// 它没有或算法跟 TradingView 不一致的（MACD、DMI/ADX、日内 VWAP、一目均衡表、Delta / CVD）自己写。
// 配色用 KATANA 的系列色板。

const ta = new IndicatorsSync()

export const STUDY_COLORS = ['#e85a12', '#3c86d8', '#3fa652', '#9a6fe0', '#b5841a', '#1fa3bb', '#d9527c'] as const
const [ORANGE, BLUE, GREEN, VIOLET, AMBER, CYAN, PINK] = STUDY_COLORS
const UP = '#5bd36b'
const DOWN = '#ff5a5a'
const MUTED = 'rgba(237,230,214,0.35)'

/** 库的输出比输入短（前面不足一个周期的点不输出），左边补 null 对齐到 K 线。 */
function align(values: readonly number[], length: number): Series {
  const out: Series = new Array(length).fill(null)
  const shift = length - values.length
  for (let index = Math.max(0, -shift); index < values.length; index++) {
    const value = values[index]
    out[index + shift] = Number.isFinite(value) ? value : null
  }
  return out
}

function safe(run: () => number[], length: number): Series {
  try {
    return align(run(), length)
  } catch {
    return new Array(length).fill(null)
  }
}

export function source(bars: readonly Bar[], kind: Source): number[] {
  switch (kind) {
    case 'open':
      return bars.map((bar) => bar.open)
    case 'high':
      return bars.map((bar) => bar.high)
    case 'low':
      return bars.map((bar) => bar.low)
    case 'hl2':
      return bars.map((bar) => (bar.high + bar.low) / 2)
    case 'hlc3':
      return bars.map((bar) => (bar.high + bar.low + bar.close) / 3)
    case 'ohlc4':
      return bars.map((bar) => (bar.open + bar.high + bar.low + bar.close) / 4)
    default:
      return bars.map((bar) => bar.close)
  }
}

const cols = (bars: readonly Bar[]) => ({
  high: bars.map((bar) => bar.high),
  low: bars.map((bar) => bar.low),
  close: bars.map((bar) => bar.close),
  volume: bars.map((bar) => bar.volume),
})

/** EMA 以第一个值起算（TradingView ta.ema 的做法）。 */
export function ema(values: readonly (number | null)[], length: number): Series {
  const alpha = 2 / (length + 1)
  const out: Series = []
  let previous: number | null = null
  for (const value of values) {
    if (value === null) {
      out.push(previous === null ? null : previous)
      continue
    }
    previous = previous === null ? value : alpha * value + (1 - alpha) * previous
    out.push(previous)
  }
  return out
}

/** Wilder 平滑（TradingView ta.rma）：前 length 个取简单平均做种子。 */
export function rma(values: readonly number[], length: number): Series {
  const out: Series = new Array(values.length).fill(null)
  let sum = 0
  let previous: number | null = null
  for (let index = 0; index < values.length; index++) {
    if (previous === null) {
      sum += values[index]
      if (index === length - 1) {
        previous = sum / length
        out[index] = previous
      }
      continue
    }
    previous = (previous * (length - 1) + values[index]) / length
    out[index] = previous
  }
  return out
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
/** 水平线的位置（超买超卖、零轴）：改线不改指标值，所以图例上不写。 */
const level = (key: string, label: string, value: number, min: number, max: number): StudyInput => ({
  ...float(key, label, value, min, max, 1),
  legend: false,
})
const src = (value: Source = 'close'): StudyInput => ({ key: 'source', label: '来源', type: 'source', default: value })

const line = (key: string, title: string, values: Series, color: string, extra: Partial<Plot> = {}): Plot => ({
  key,
  title,
  kind: 'line',
  values,
  color,
  ...extra,
})
const out = (plots: Plot[], extra: Partial<StudyOutput> = {}): StudyOutput => ({ ...emptyOutput(), plots, ...extra })
const n = (inputs: StudyInputs, key: string) => Number(inputs[key])
const signColors = (values: Series) => values.map((value) => (value === null ? null : value >= 0 ? UP : DOWN))
const dayOf = (time: number) => Math.floor(time / 86_400_000)

function highest(values: readonly number[], index: number, length: number) {
  let value = -Infinity
  for (let k = Math.max(0, index - length + 1); k <= index; k++) value = Math.max(value, values[k])
  return value
}
function lowest(values: readonly number[], index: number, length: number) {
  let value = Infinity
  for (let k = Math.max(0, index - length + 1); k <= index; k++) value = Math.min(value, values[k])
  return value
}
const donchianMid = (high: number[], low: number[], length: number): Series =>
  high.map((_, index) => (index < length - 1 ? null : (highest(high, index, length) + lowest(low, index, length)) / 2))

export const STUDIES: readonly StudyDef[] = [
  {
    id: 'sma',
    title: 'SMA 均线',
    short: 'SMA',
    overlay: true,
    precision: null,
    inputs: [int('length', '长度', 20), src()],
    compute: (bars, inputs) =>
      out([
        line(
          'sma',
          'SMA',
          safe(() => ta.sma(source(bars, inputs.source as Source), n(inputs, 'length')), bars.length),
          ORANGE,
        ),
      ]),
  },
  {
    id: 'ema',
    title: 'EMA 指数均线',
    short: 'EMA',
    overlay: true,
    precision: null,
    inputs: [int('length', '长度', 20), src()],
    compute: (bars, inputs) =>
      out([line('ema', 'EMA', ema(source(bars, inputs.source as Source), n(inputs, 'length')), BLUE)]),
  },
  {
    id: 'bollinger',
    title: '布林带',
    short: 'BB',
    overlay: true,
    precision: null,
    inputs: [int('length', '长度', 20), float('mult', '标准差倍数', 2, 0.1, 10, 0.1), src()],
    compute: (bars, inputs) => {
      const length = bars.length
      let lower: Series = new Array(length).fill(null)
      let middle = lower
      let upper = lower
      try {
        const [l, m, u] = ta.bbands(source(bars, inputs.source as Source), n(inputs, 'length'), n(inputs, 'mult'))
        lower = align(l, length)
        middle = align(m, length)
        upper = align(u, length)
      } catch {
        /* 数据不够一个周期 */
      }
      return out(
        [line('upper', '上轨', upper, BLUE), line('basis', '中轨', middle, ORANGE), line('lower', '下轨', lower, BLUE)],
        { bands: [{ upper: 'upper', lower: 'lower', color: 'rgba(60,134,216,0.08)' }] },
      )
    },
  },
  {
    id: 'vwap-twap',
    title: 'VWAP（按日重置）',
    short: 'VWAP',
    overlay: true,
    precision: null,
    inputs: [src('hlc3')],
    compute: (bars, inputs) => {
      const price = source(bars, inputs.source as Source)
      let day = -1
      let pv = 0
      let volume = 0
      const values: Series = bars.map((bar, index) => {
        if (dayOf(bar.time) !== day) {
          day = dayOf(bar.time)
          pv = 0
          volume = 0
        }
        pv += price[index] * bar.volume
        volume += bar.volume
        return volume > 0 ? pv / volume : null
      })
      return out([line('vwap', 'VWAP', values, VIOLET, { width: 2 })])
    },
  },
  {
    id: 'ichimoku',
    title: '一目均衡表',
    short: 'Ichimoku',
    overlay: true,
    precision: null,
    inputs: [
      int('conversion', '转换线', 9),
      int('base', '基准线', 26),
      int('spanB', '先行带 B', 52),
      int('displacement', '位移', 26),
    ],
    compute: (bars, inputs) => {
      const { high, low, close } = cols(bars)
      const conversion = donchianMid(high, low, n(inputs, 'conversion'))
      const base = donchianMid(high, low, n(inputs, 'base'))
      const spanA = conversion.map((value, index) =>
        value === null || base[index] === null ? null : (value + base[index]!) / 2,
      )
      const spanB = donchianMid(high, low, n(inputs, 'spanB'))
      const shift = n(inputs, 'displacement') - 1
      return out(
        [
          line('conversion', '转换线', conversion, BLUE),
          line('base', '基准线', base, PINK),
          line('lagging', '迟行线', close, GREEN, { offset: -shift }),
          line('spanA', '先行带 A', spanA, 'rgba(91,211,107,0.7)', { offset: shift }),
          line('spanB', '先行带 B', spanB, 'rgba(255,90,90,0.7)', { offset: shift }),
        ],
        { bands: [{ upper: 'spanA', lower: 'spanB', color: 'rgba(181,132,26,0.10)' }] },
      )
    },
  },
  {
    id: 'psar',
    title: '抛物线 SAR',
    short: 'SAR',
    overlay: true,
    precision: null,
    inputs: [float('step', '加速因子', 0.02, 0.001, 1, 0.001), float('max', '最大值', 0.2, 0.01, 1, 0.01)],
    compute: (bars, inputs) => {
      const { high, low } = cols(bars)
      return out([
        {
          key: 'sar',
          title: 'SAR',
          kind: 'circles',
          values: safe(() => ta.psar(high, low, n(inputs, 'step'), n(inputs, 'max')), bars.length),
          color: AMBER,
        },
      ])
    },
  },
  {
    id: 'rsi',
    title: 'RSI 相对强弱',
    short: 'RSI',
    overlay: false,
    precision: 2,
    inputs: [
      int('length', '长度', 14),
      src(),
      level('upper', '超买线', 70, 0, 100),
      level('middle', '中线', 50, 0, 100),
      level('lower', '超卖线', 30, 0, 100),
    ],
    compute: (bars, inputs) =>
      out(
        [
          line(
            'rsi',
            'RSI',
            safe(() => ta.rsi(source(bars, inputs.source as Source), n(inputs, 'length')), bars.length),
            VIOLET,
          ),
        ],
        {
          levels: [
            { value: n(inputs, 'upper'), color: MUTED, dashed: true },
            { value: n(inputs, 'middle'), color: 'rgba(237,230,214,0.18)', dashed: true },
            { value: n(inputs, 'lower'), color: MUTED, dashed: true },
          ],
          levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(154,111,224,0.07)' }],
        },
      ),
  },
  {
    id: 'macd',
    title: 'MACD',
    short: 'MACD',
    overlay: false,
    precision: null,
    inputs: [int('fast', '快线', 12), int('slow', '慢线', 26), int('signal', '信号线', 9), src()],
    compute: (bars, inputs) => {
      const values = source(bars, inputs.source as Source)
      const fast = ema(values, n(inputs, 'fast'))
      const slow = ema(values, n(inputs, 'slow'))
      const macd = fast.map((value, index) => (value === null || slow[index] === null ? null : value - slow[index]!))
      const signal = ema(macd, n(inputs, 'signal'))
      const hist = macd.map((value, index) =>
        value === null || signal[index] === null ? null : value - signal[index]!,
      )
      const colors = hist.map((value, index) => {
        if (value === null) return null
        const previous = hist[index - 1] ?? value
        return value >= 0 ? (value >= previous ? '#26a69a' : '#b2dfdb') : value <= previous ? '#ff5252' : '#ffcdd2'
      })
      return out(
        [
          { key: 'hist', title: '柱', kind: 'histogram', values: hist, color: '#26a69a', colors },
          line('macd', 'MACD', macd, BLUE),
          line('signal', '信号', signal, ORANGE),
        ],
        { levels: [{ value: 0, color: 'rgba(237,230,214,0.2)' }] },
      )
    },
  },
  {
    id: 'stochastic',
    title: '随机指标 KD',
    short: 'Stoch',
    overlay: false,
    precision: 2,
    inputs: [
      int('k', '%K 长度', 14),
      int('smooth', '%K 平滑', 1),
      int('d', '%D 平滑', 3),
      level('upper', '超买线', 80, 0, 100),
      level('lower', '超卖线', 20, 0, 100),
    ],
    compute: (bars, inputs) => {
      const { high, low, close } = cols(bars)
      let k: Series = new Array(bars.length).fill(null)
      let d = k
      try {
        const [kv, dv] = ta.stoch(high, low, close, n(inputs, 'k'), n(inputs, 'smooth'), n(inputs, 'd'))
        k = align(kv, bars.length)
        d = align(dv, bars.length)
      } catch {
        /* 数据不够 */
      }
      return out([line('k', '%K', k, BLUE), line('d', '%D', d, ORANGE)], {
        levels: [
          { value: n(inputs, 'upper'), color: MUTED, dashed: true },
          { value: n(inputs, 'lower'), color: MUTED, dashed: true },
        ],
        levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(60,134,216,0.06)' }],
      })
    },
  },
  {
    id: 'cci',
    title: 'CCI 顺势指标',
    short: 'CCI',
    overlay: false,
    precision: 2,
    inputs: [
      int('length', '长度', 20),
      level('upper', '超买线', 100, -1000, 1000),
      level('middle', '零轴', 0, -1000, 1000),
      level('lower', '超卖线', -100, -1000, 1000),
    ],
    compute: (bars, inputs) => {
      const { high, low, close } = cols(bars)
      return out(
        [
          line(
            'cci',
            'CCI',
            safe(() => ta.cci(high, low, close, n(inputs, 'length')), bars.length),
            CYAN,
          ),
        ],
        {
          levels: [
            { value: n(inputs, 'upper'), color: MUTED, dashed: true },
            { value: n(inputs, 'middle'), color: 'rgba(237,230,214,0.18)', dashed: true },
            { value: n(inputs, 'lower'), color: MUTED, dashed: true },
          ],
          levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(31,163,187,0.06)' }],
        },
      )
    },
  },
  {
    id: 'mfi',
    title: 'MFI 资金流量',
    short: 'MFI',
    overlay: false,
    precision: 2,
    inputs: [int('length', '长度', 14), level('upper', '超买线', 80, 0, 100), level('lower', '超卖线', 20, 0, 100)],
    compute: (bars, inputs) => {
      const { high, low, close, volume } = cols(bars)
      return out(
        [
          line(
            'mfi',
            'MFI',
            safe(() => ta.mfi(high, low, close, volume, n(inputs, 'length')), bars.length),
            PINK,
          ),
        ],
        {
          levels: [
            { value: n(inputs, 'upper'), color: MUTED, dashed: true },
            { value: n(inputs, 'lower'), color: MUTED, dashed: true },
          ],
          levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(217,82,124,0.06)' }],
        },
      )
    },
  },
  {
    id: 'obv',
    title: 'OBV 能量潮',
    short: 'OBV',
    overlay: false,
    precision: 0,
    inputs: [],
    compute: (bars) => {
      const { close, volume } = cols(bars)
      return out([
        line(
          'obv',
          'OBV',
          safe(() => ta.obv(close, volume), bars.length),
          BLUE,
        ),
      ])
    },
  },
  {
    id: 'adl',
    title: 'ADL 累积派发线',
    short: 'ADL',
    overlay: false,
    precision: 0,
    inputs: [],
    compute: (bars) => {
      const { high, low, close, volume } = cols(bars)
      return out([
        line(
          'adl',
          'ADL',
          safe(() => ta.ad(high, low, close, volume), bars.length),
          CYAN,
        ),
      ])
    },
  },
  {
    id: 'adx',
    title: 'ADX 趋向指标',
    short: 'ADX',
    overlay: false,
    precision: 2,
    inputs: [int('length', 'DI 长度', 14), int('smoothing', 'ADX 平滑', 14)],
    compute: (bars, inputs) => {
      const length = n(inputs, 'length')
      const plusDm: number[] = []
      const minusDm: number[] = []
      const tr: number[] = []
      bars.forEach((bar, index) => {
        const previous = bars[index - 1]
        const up = previous ? bar.high - previous.high : 0
        const down = previous ? previous.low - bar.low : 0
        plusDm.push(up > down && up > 0 ? up : 0)
        minusDm.push(down > up && down > 0 ? down : 0)
        tr.push(
          previous
            ? Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close))
            : bar.high - bar.low,
        )
      })
      const atr = rma(tr, length)
      const plus = rma(plusDm, length).map((value, index) =>
        value === null || !atr[index] ? null : (100 * value) / atr[index]!,
      )
      const minus = rma(minusDm, length).map((value, index) =>
        value === null || !atr[index] ? null : (100 * value) / atr[index]!,
      )
      const dx = plus.map((value, index) =>
        value === null || minus[index] === null
          ? null
          : (100 * Math.abs(value - minus[index]!)) / Math.max(value + minus[index]!, 1e-12),
      )
      const firstDx = dx.findIndex((value) => value !== null)
      const adx: Series = new Array(bars.length).fill(null)
      if (firstDx >= 0)
        rma(
          dx.slice(firstDx).map((value) => value ?? 0),
          n(inputs, 'smoothing'),
        ).forEach((value, index) => {
          adx[firstDx + index] = value
        })
      return out([
        line('adx', 'ADX', adx, PINK, { width: 2 }),
        line('plus', '+DI', plus, GREEN),
        line('minus', '−DI', minus, DOWN),
      ])
    },
  },
  {
    id: 'volume',
    title: '成交量',
    short: 'Vol',
    overlay: false,
    precision: null,
    inputs: [int('ma', '均线长度（0 = 不画）', 20, 0, 500)],
    compute: (bars, inputs) => {
      const volume: Series = bars.map((bar) => bar.volume)
      const plots: Plot[] = [
        {
          key: 'volume',
          title: '量',
          kind: 'histogram',
          values: volume,
          color: UP,
          colors: bars.map((bar) => (bar.close >= bar.open ? 'rgba(91,211,107,0.55)' : 'rgba(255,90,90,0.55)')),
        },
      ]
      if (n(inputs, 'ma') > 0)
        plots.push(
          line(
            'ma',
            '均量',
            safe(
              () =>
                ta.sma(
                  bars.map((bar) => bar.volume),
                  n(inputs, 'ma'),
                ),
              bars.length,
            ),
            AMBER,
          ),
        )
      return out(plots)
    },
  },
  {
    id: 'balance-of-power',
    title: '多空力量平衡',
    short: 'BOP',
    overlay: false,
    precision: 3,
    inputs: [],
    compute: (bars) => {
      const values: Series = bars.map((bar) =>
        bar.high === bar.low ? 0 : (bar.close - bar.open) / (bar.high - bar.low),
      )
      return out([{ key: 'bop', title: 'BOP', kind: 'histogram', values, color: UP, colors: signColors(values) }], {
        levels: [{ value: 0, color: 'rgba(237,230,214,0.2)' }],
      })
    },
  },
  ...DELTA_STUDIES,
  DELTA_TURNAROUND,
  ...CLUSTER_STUDIES,
  CLUSTER_STATISTICS,
  SPEED_OF_TAPE,
  INITIAL_BALANCE,
  ...VOLUME_PROFILE_STUDIES,
  ...PINE_STUDIES,
]

const INDEX = new Map(STUDIES.map((study) => [study.id, study]))
export const studyDef = (id: string): StudyDef | undefined => INDEX.get(id)

/** 用默认值补齐、夹到范围内。 */
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i

export function resolveInputs(def: StudyDef, given: StudyInputs = {}): StudyInputs {
  const result: StudyInputs = {}
  for (const input of def.inputs) {
    const value = given[input.key]
    if (input.type === 'int' || input.type === 'float') {
      const number = typeof value === 'number' && Number.isFinite(value) ? value : input.default
      const clamped = Math.min(input.max, Math.max(input.min, number))
      result[input.key] = input.type === 'int' ? Math.round(clamped) : clamped
    } else if (input.type === 'source')
      result[input.key] =
        typeof value === 'string' && ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'].includes(value)
          ? value
          : input.default
    else if (input.type === 'enum')
      result[input.key] = input.options.some(([id]) => id === value) ? (value as string) : input.default
    else if (input.type === 'order') result[input.key] = typeof value === 'string' ? value : input.default
    else if (input.type === 'color')
      result[input.key] = typeof value === 'string' && HEX.test(value) ? value : input.default
    else result[input.key] = typeof value === 'boolean' ? value : input.default
  }
  return result
}

/** 柱上有没有主动买卖（价位明细或主动买入量）。 */
export const hasSides = (bars: readonly Bar[]) =>
  bars.some((bar) => bar.priceVolumes !== undefined || bar.buyVolume !== undefined)

export function computeStudy(
  def: StudyDef,
  bars: readonly Bar[],
  given?: StudyInputs,
  env: StudyEnv = { tick: 0, visible: null },
): StudyOutput {
  // 要主动买卖的画线指标，柱上一点都没有时不出图（表格照画：成交量、时间那几行还有）。
  if (def.needs === 'trades' && !def.table && !hasSides(bars)) return emptyOutput()
  return def.compute(bars, resolveInputs(def, given), env)
}
