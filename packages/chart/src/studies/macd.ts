// SPDX-License-Identifier: AGPL-3.0-only
import { maOptions, maTypeInput } from './ma-inputs'
import { movingAverage, source } from './moving-averages'
import { BLUE, int, line, n, ORANGE, out, src } from './study-kit'
import type { Source, StudyDef } from './types'

export const MACD: StudyDef = {
  id: 'macd',
  title: 'MACD',
  short: 'MACD',
  overlay: false,
  precision: null,
  // TradingView 的 Oscillator MA type、Signal MA type：只有 EMA、SMA，不进图例。
  inputs: [
    int('fast', 'Fast length', 12),
    int('slow', 'Slow length', 26),
    int('signal', 'Signal length', 9),
    src(),
    maTypeInput('oscillatorType', 'Oscillator MA type', maOptions('ema', 'sma'), 'ema', false),
    maTypeInput('signalType', 'Signal line MA type', maOptions('ema', 'sma'), 'ema', false),
  ],
  compute: (bars, inputs) => {
    const values = source(bars, inputs.source as Source)
    const fast = movingAverage(inputs.oscillatorType, values, n(inputs, 'fast'), [])
    const slow = movingAverage(inputs.oscillatorType, values, n(inputs, 'slow'), [])
    const macd = fast.map((value, index) => (value === null || slow[index] === null ? null : value - slow[index]!))
    const signal = movingAverage(inputs.signalType, macd, n(inputs, 'signal'), [])
    const hist = macd.map((value, index) => (value === null || signal[index] === null ? null : value - signal[index]!))
    const colors = hist.map((value, index) => {
      if (value === null) return null
      const previous = hist[index - 1] ?? value
      return value >= 0 ? (value >= previous ? '#26a69a' : '#b2dfdb') : value <= previous ? '#ff5252' : '#ffcdd2'
    })
    return out(
      [
        { key: 'hist', title: 'Histogram', kind: 'histogram', values: hist, color: '#26a69a', colors },
        line('macd', 'MACD', macd, BLUE),
        line('signal', 'Signal', signal, ORANGE),
      ],
      { levels: [{ value: 0, color: 'rgba(237,230,214,0.2)' }] },
    )
  },
}
