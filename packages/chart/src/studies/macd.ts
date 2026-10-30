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
    int('fast', '快线', 12),
    int('slow', '慢线', 26),
    int('signal', '信号线', 9),
    src(),
    maTypeInput('oscillatorType', '震荡线均线类型', maOptions('ema', 'sma'), 'ema', false),
    maTypeInput('signalType', '信号线均线类型', maOptions('ema', 'sma'), 'ema', false),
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
        { key: 'hist', title: '柱', kind: 'histogram', values: hist, color: '#26a69a', colors },
        line('macd', 'MACD', macd, BLUE),
        line('signal', '信号', signal, ORANGE),
      ],
      { levels: [{ value: 0, color: 'rgba(237,230,214,0.2)' }] },
    )
  },
}
