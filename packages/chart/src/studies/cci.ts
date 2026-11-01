// SPDX-License-Identifier: AGPL-3.0-only
import { smoothing, smoothingInputs } from './ma-inputs'
import { movingAverage, source } from './moving-averages'
import { CYAN, int, level, line, MUTED, n, out, src } from './study-kit'
import type { Series, Source, StudyDef } from './types'

/** CCI（TradingView 的写法）：(src − sma(src)) / (0.015 · 平均绝对偏差)；偏差为 0 时为 0。 */
function cci(values: readonly number[], length: number): Series {
  const mean = movingAverage('sma', values, length, [])
  return values.map((value, index) => {
    const average = mean[index]
    if (average === null) return null
    let deviation = 0
    for (let k = index - length + 1; k <= index; k++) deviation += Math.abs(values[k] - average)
    deviation /= length
    return deviation === 0 ? 0 : (value - average) / (0.015 * deviation)
  })
}

export const CCI: StudyDef = {
  id: 'cci',
  title: 'CCI · Commodity Channel Index',
  short: 'CCI',
  overlay: false,
  precision: 2,
  inputs: [
    int('length', 'Length', 20),
    src('hlc3'),
    level('upper', 'Overbought', 100, -1000, 1000),
    level('middle', 'Zero line', 0, -1000, 1000),
    level('lower', 'Oversold', -100, -1000, 1000),
    ...smoothingInputs,
  ],
  compute: (bars, inputs) => {
    const values = cci(source(bars, inputs.source as Source), n(inputs, 'length'))
    const smooth = smoothing(values, bars, inputs, 'CCI-based MA')
    return out([line('cci', 'CCI', values, CYAN), ...smooth.plots], {
      bands: smooth.bands,
      levels: [
        { value: n(inputs, 'upper'), color: MUTED, dashed: true },
        { value: n(inputs, 'middle'), color: 'rgba(237,230,214,0.18)', dashed: true },
        { value: n(inputs, 'lower'), color: MUTED, dashed: true },
      ],
      levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(31,163,187,0.06)' }],
    })
  },
}
