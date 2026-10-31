// SPDX-License-Identifier: AGPL-3.0-only
import { smoothing, smoothingInputs } from './ma-inputs'
import { source } from './moving-averages'
import { int, level, line, MUTED, n, out, safe, src, ta, VIOLET } from './study-kit'
import type { Source, StudyDef } from './types'

export const RSI: StudyDef = {
  id: 'rsi',
  title: 'RSI · Relative Strength Index',
  short: 'RSI',
  overlay: false,
  precision: 2,
  inputs: [
    int('length', 'Length', 14),
    src(),
    level('upper', 'Overbought', 70, 0, 100),
    level('middle', 'Middle', 50, 0, 100),
    level('lower', 'Oversold', 30, 0, 100),
    ...smoothingInputs,
  ],
  compute: (bars, inputs) => {
    const rsi = safe(() => ta.rsi(source(bars, inputs.source as Source), n(inputs, 'length')), bars.length)
    const smooth = smoothing(rsi, bars, inputs, 'RSI-based MA')
    return out([line('rsi', 'RSI', rsi, VIOLET), ...smooth.plots], {
      bands: smooth.bands,
      levels: [
        { value: n(inputs, 'upper'), color: MUTED, dashed: true },
        { value: n(inputs, 'middle'), color: 'rgba(237,230,214,0.18)', dashed: true },
        { value: n(inputs, 'lower'), color: MUTED, dashed: true },
      ],
      levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(154,111,224,0.07)' }],
    })
  },
}
