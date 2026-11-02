// SPDX-License-Identifier: AGPL-3.0-only
import { maTypeInput, offsetInput, TV_MA_TYPES, volumes } from './ma-inputs'
import { movingAverage, source, stdev } from './moving-averages'
import { BLUE, float, int, line, n, ORANGE, out, src } from './study-kit'
import type { Source, StudyDef } from './types'

export const BOLLINGER: StudyDef = {
  id: 'bollinger',
  title: 'Bollinger Bands',
  short: 'BB',
  overlay: true,
  precision: null,
  // TradingView 的 Length、Basis MA Type、Source、StdDev、Offset；前三个沿用原来的先后，均线类型与位移排在后面。
  inputs: [
    int('length', 'Length', 20),
    float('mult', 'StdDev multiplier', 2, 0.1, 10, 0.1),
    src(),
    maTypeInput('type', 'MA type', TV_MA_TYPES, 'sma'),
    offsetInput,
  ],
  compute: (bars, inputs) => {
    const values = source(bars, inputs.source as Source)
    const length = n(inputs, 'length')
    const offset = n(inputs, 'offset')
    const basis = movingAverage(inputs.type, values, length, volumes(bars))
    const dev = stdev(values, length)
    const edge = (sign: number) =>
      basis.map((value, index) =>
        value === null || dev[index] === null ? null : value + sign * n(inputs, 'mult') * dev[index]!,
      )
    return out(
      [
        line('upper', 'Upper', edge(1), BLUE, { offset }),
        line('basis', 'Basis', basis, ORANGE, { offset }),
        line('lower', 'Lower', edge(-1), BLUE, { offset }),
      ],
      { bands: [{ upper: 'upper', lower: 'lower', color: 'rgba(60,134,216,0.08)' }] },
    )
  },
}
