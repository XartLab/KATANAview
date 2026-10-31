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
    title: "Kaufman's Adaptive Moving Average (KAMA)",
    short: 'KAMA',
    overlay: true,
    precision: null,
    inputs: [src(), int('length', 'ER length', 10), int('fast', 'Fast length', 2), int('slow', 'Slow length', 30)],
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
    title: 'Stochastic Momentum Index (SMI)',
    short: 'SMI',
    overlay: false,
    precision: 2,
    inputs: [int('k', '%K length', 10), int('d', '%D length', 3), int('ema', 'EMA length', 3)],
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
    title: 'Chandelier Exit',
    short: 'CE',
    overlay: true,
    precision: null,
    inputs: [
      int('length', 'Length', 22),
      int('atrLength', 'ATR length', 22),
      float('multiplier', 'ATR multiplier', 3, 0.1, 50, 0.1),
    ],
    compute: (bars, inputs) => {
      const { long, short } = chandelierExit(bars, n(inputs, 'length'), n(inputs, 'atrLength'), n(inputs, 'multiplier'))
      return out([line('long', 'Long exit', long, BLUE), line('short', 'Short exit', short, ORANGE)])
    },
  },
  {
    id: 'pmo',
    title: 'Price Momentum Oscillator (PMO)',
    short: 'PMO',
    overlay: false,
    precision: 3,
    inputs: [src(), int('length1', 'Length 1', 35), int('length2', 'Length 2', 20), int('signal', 'Signal length', 10)],
    compute: (bars, inputs) => {
      const result = pmo(
        source(bars, inputs.source as Source),
        n(inputs, 'length1'),
        n(inputs, 'length2'),
        n(inputs, 'signal'),
      )
      return out([line('pmo', 'PMO', result.pmo, BLUE), line('signal', 'Signal', result.signal, ORANGE)], {
        levels: [{ value: 0, color: MUTED }],
      })
    },
  },
  {
    id: 'linear-regression',
    title: 'Linear Regression',
    short: 'LinReg',
    overlay: true,
    precision: null,
    inputs: [
      int('count', 'Bar count', 100, 2),
      float('upperDeviation', 'Upper deviation', 2, 0, 20, 0.1),
      float('lowerDeviation', 'Lower deviation', 2, 0, 20, 0.1),
      { key: 'useUpper', label: 'Show upper band', type: 'bool', default: true, legend: false },
      { key: 'useLower', label: 'Show lower band', type: 'bool', default: true, legend: false },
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
        line('middle', 'Regression line', result.middle, BLUE),
        line('upper', 'Upper', inputs.useUpper ? result.upper : blank, ORANGE),
        line('lower', 'Lower', inputs.useLower ? result.lower : blank, ORANGE),
      ])
    },
  },
]
