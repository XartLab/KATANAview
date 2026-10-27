// SPDX-License-Identifier: AGPL-3.0-only
import { chandelierExit, linearRegressionChannel, pmo } from './momentum-stops'
import { ema, kaufman, source } from './moving-averages'
import { stochasticMomentum } from './stochastics'
import { BLUE, float, int, line, MUTED, n, ORANGE, out, src } from './study-kit'
import type { Series, Source, StudyDef } from './types'

// TradingView 内置指标页（2026-10-26 读）里有、前面各家族没有的几个：KAMA、SMI（带 EMA 线）、吊灯止损、PMO、线性回归通道。
// 算法在 moving-averages.ts / stochastics.ts / momentum-stops.ts；默认值页面没写的取经典值，对齐表标「待核对」。
export const TRADINGVIEW_STUDIES: readonly StudyDef[] = [
  {
    id: 'kama',
    title: '考夫曼自适应均线 KAMA',
    short: 'KAMA',
    overlay: true,
    precision: null,
    inputs: [src(), int('length', 'ER 长度', 10), int('fast', '快线长度', 2), int('slow', '慢线长度', 30)],
    compute: (bars, inputs) =>
      out([
        line(
          'kama',
          'KAMA',
          kaufman(source(bars, inputs.source as Source), n(inputs, 'length'), n(inputs, 'fast'), n(inputs, 'slow')),
          ORANGE,
        ),
      ]),
  },
  {
    id: 'smi',
    title: '随机动量指数 SMI（含 EMA 线）',
    short: 'SMI',
    overlay: false,
    precision: 2,
    inputs: [int('k', '%K 长度', 10), int('d', '%D 长度', 3), int('ema', 'EMA 长度', 3)],
    compute: (bars, inputs) => {
      const smi = stochasticMomentum(bars, n(inputs, 'k'), n(inputs, 'd'))
      return out([line('smi', 'SMI', smi, BLUE), line('signal', 'EMA', ema(smi, n(inputs, 'ema')), ORANGE)], {
        levels: [
          { value: 40, color: MUTED, dashed: true },
          { value: 0, color: MUTED },
          { value: -40, color: MUTED, dashed: true },
        ],
      })
    },
  },
  {
    id: 'chandelier-exit',
    title: '吊灯止损',
    short: 'CE',
    overlay: true,
    precision: null,
    inputs: [
      int('length', '长度', 22),
      int('atrLength', 'ATR 长度', 22),
      float('multiplier', 'ATR 倍数', 3, 0.1, 50, 0.1),
    ],
    compute: (bars, inputs) => {
      const { long, short } = chandelierExit(bars, n(inputs, 'length'), n(inputs, 'atrLength'), n(inputs, 'multiplier'))
      return out([line('long', '多头离场', long, BLUE), line('short', '空头离场', short, ORANGE)])
    },
  },
  {
    id: 'pmo',
    title: '价格动量振荡 PMO',
    short: 'PMO',
    overlay: false,
    precision: 3,
    inputs: [src(), int('length1', '长度 1', 35), int('length2', '长度 2', 20), int('signal', '信号线长度', 10)],
    compute: (bars, inputs) => {
      const result = pmo(
        source(bars, inputs.source as Source),
        n(inputs, 'length1'),
        n(inputs, 'length2'),
        n(inputs, 'signal'),
      )
      return out([line('pmo', 'PMO', result.pmo, BLUE), line('signal', '信号线', result.signal, ORANGE)], {
        levels: [{ value: 0, color: MUTED }],
      })
    },
  },
  {
    id: 'linear-regression',
    title: '线性回归通道',
    short: 'LinReg',
    overlay: true,
    precision: null,
    inputs: [
      int('count', '根数', 100, 2),
      float('upperDeviation', '上轨偏差', 2, 0, 20, 0.1),
      float('lowerDeviation', '下轨偏差', 2, 0, 20, 0.1),
      { key: 'useUpper', label: '显示上轨', type: 'bool', default: true, legend: false },
      { key: 'useLower', label: '显示下轨', type: 'bool', default: true, legend: false },
      src(),
    ],
    compute: (bars, inputs) => {
      const result = linearRegressionChannel(
        source(bars, inputs.source as Source),
        n(inputs, 'count'),
        n(inputs, 'upperDeviation'),
        n(inputs, 'lowerDeviation'),
      )
      const blank: Series = bars.map(() => null)
      return out([
        line('middle', '回归线', result.middle, BLUE),
        line('upper', '上轨', inputs.useUpper ? result.upper : blank, ORANGE),
        line('lower', '下轨', inputs.useLower ? result.lower : blank, ORANGE),
      ])
    },
  },
]
