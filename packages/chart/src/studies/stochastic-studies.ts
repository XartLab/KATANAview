// SPDX-License-Identifier: AGPL-3.0-only
import { ema, source } from './moving-averages'
import {
  doubleStochastic,
  doubleStochasticBressert,
  kdFast,
  kdj,
  kdSlow,
  stochasticDiNapoli,
  stochasticMomentum,
  stochasticPercentile,
} from './stochastics'
import {
  align,
  AMBER,
  BLUE,
  cols,
  CYAN,
  int,
  level,
  line,
  MUTED,
  n,
  ORANGE,
  out,
  PINK,
  src,
  ta,
  VIOLET,
} from './study-kit'
import type { Plot, Series, Source, StudyDef, StudyInputs, StudyOutput } from './types'

const STOCHASTIC: StudyDef = {
  id: 'stochastic',
  title: 'Stochastic',
  short: 'Stoch',
  overlay: false,
  precision: 2,
  inputs: [
    int('k', '%K length', 14),
    int('smooth', '%K smoothing', 1),
    int('d', '%D smoothing', 3),
    level('upper', 'Overbought', 80, 0, 100),
    level('lower', 'Oversold', 20, 0, 100),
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
}

// 随机类（#847）。算法在 stochastics.ts；取法与默认参数照 ATAS Technical/*.cs（2026-10-24 读）。
// ATAS 的 KD 用红绿两色，跟 K 线涨跌色撞，这里换成系列色板里的蓝、琥珀、紫。80 / 20 参考线 ATAS 没有，照我们已有的 Stochastic 加上、可改。
const stochLevels = [level('upper', 'Overbought', 80, 0, 100), level('lower', 'Oversold', 20, 0, 100)]

function bounded(plots: Plot[], inputs: StudyInputs, color: string): StudyOutput {
  return out(plots, {
    levels: [
      { value: n(inputs, 'upper'), color: MUTED, dashed: true },
      { value: n(inputs, 'lower'), color: MUTED, dashed: true },
    ],
    levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color }],
  })
}

const kdInputs = (slow: boolean) => [
  int('k', '%K length', 10),
  int('d', '%D length', 10),
  ...(slow ? [int('slow', 'Slow %D length', 10)] : []),
  ...stochLevels,
]

export const STOCHASTIC_STUDIES: readonly StudyDef[] = [
  STOCHASTIC,
  {
    id: 'kd-fast',
    title: 'KD - Fast',
    short: 'KD Fast',
    overlay: false,
    precision: 2,
    inputs: kdInputs(false),
    compute: (bars, inputs) => {
      const { k, d } = kdFast(bars, n(inputs, 'k'), n(inputs, 'd'))
      return bounded([line('k', '%K', k, BLUE), line('d', '%D', d, AMBER)], inputs, 'rgba(60,134,216,0.06)')
    },
  },
  {
    id: 'kd-slow',
    title: 'KD - Slow',
    short: 'KD Slow',
    overlay: false,
    precision: 2,
    inputs: kdInputs(true),
    compute: (bars, inputs) => {
      const { k, d } = kdSlow(bars, n(inputs, 'k'), n(inputs, 'd'), n(inputs, 'slow'))
      return bounded([line('k', '%K', k, BLUE), line('d', '%D', d, AMBER)], inputs, 'rgba(60,134,216,0.06)')
    },
  },
  {
    id: 'kdj',
    title: 'KDJ',
    short: 'KDJ',
    overlay: false,
    precision: 2,
    inputs: kdInputs(true),
    compute: (bars, inputs) => {
      const { k, d, j } = kdj(bars, n(inputs, 'k'), n(inputs, 'd'), n(inputs, 'slow'))
      return bounded(
        [line('k', 'K', k, BLUE), line('d', 'D', d, AMBER), line('j', 'J', j, VIOLET)],
        inputs,
        'rgba(60,134,216,0.06)',
      )
    },
  },
  {
    id: 'double-stochastic',
    title: 'Double Stochastic',
    short: 'DS',
    overlay: false,
    precision: 2,
    inputs: [int('length', 'Length', 10), int('smoothing', 'EMA smoothing', 10), ...stochLevels],
    compute: (bars, inputs) =>
      bounded(
        [line('ds', 'DS', doubleStochastic(bars, n(inputs, 'length'), n(inputs, 'smoothing')), CYAN)],
        inputs,
        'rgba(31,163,187,0.06)',
      ),
  },
  {
    id: 'double-stochastic-bressert',
    title: 'Double Stochastic - Bressert',
    short: 'DSS Bressert',
    overlay: false,
    precision: 2,
    inputs: [
      int('length', 'Length', 10),
      int('smoothing', 'EMA smoothing', 10),
      int('smooth', 'Second smoothing', 10),
      ...stochLevels,
    ],
    compute: (bars, inputs) =>
      bounded(
        [
          line(
            'dss',
            'DSS',
            doubleStochasticBressert(bars, n(inputs, 'length'), n(inputs, 'smoothing'), n(inputs, 'smooth')),
            VIOLET,
          ),
        ],
        inputs,
        'rgba(154,111,224,0.06)',
      ),
  },
  {
    id: 'stochastic-dinapoli',
    title: 'Preferred Stochastic - DiNapoli',
    short: 'Stoch DiNapoli',
    overlay: false,
    precision: 2,
    inputs: kdInputs(true),
    compute: (bars, inputs) => {
      const { fast, slow } = stochasticDiNapoli(bars, n(inputs, 'k'), n(inputs, 'd'), n(inputs, 'slow'))
      return bounded(
        [line('fast', 'Fast', fast, BLUE), line('slow', 'Slow', slow, PINK)],
        inputs,
        'rgba(60,134,216,0.06)',
      )
    },
  },
  {
    id: 'stochastic-percentile',
    title: 'Stochastic - Percentile',
    short: 'Stoch %ile',
    overlay: false,
    precision: 2,
    inputs: [int('length', 'Length', 10, 2), int('smoothing', 'SMA smoothing', 10), src(), ...stochLevels],
    compute: (bars, inputs) =>
      bounded(
        [
          line(
            'percentile',
            'Percentile',
            stochasticPercentile(source(bars, inputs.source as Source), n(inputs, 'length'), n(inputs, 'smoothing')),
            CYAN,
          ),
        ],
        inputs,
        'rgba(31,163,187,0.06)',
      ),
  },
  {
    id: 'stochastic-momentum',
    title: 'Stochastic Momentum Index',
    short: 'SMI',
    overlay: false,
    precision: 2,
    inputs: [int('k', '%K length', 10), int('d', '%D length', 10), int('ema', 'EMA smoothing', 15)],
    compute: (bars, inputs) =>
      out([line('smi', 'SMI', ema(stochasticMomentum(bars, n(inputs, 'k'), n(inputs, 'd')), n(inputs, 'ema')), BLUE)], {
        levels: [{ value: 0, color: MUTED }],
      }),
  },
]
