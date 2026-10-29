// SPDX-License-Identifier: AGPL-3.0-only
import { maTypeInput, offsetInput, TV_MA_TYPES, volumes } from './ma-inputs'
import { movingAverage, source, stdev } from './moving-averages'
import { BLUE, float, int, line, n, ORANGE, out, src } from './study-kit'
import type { Source, StudyDef } from './types'

export const BOLLINGER: StudyDef = {
  id: 'bollinger',
  title: '布林带',
  short: 'BB',
  overlay: true,
  precision: null,
  // TradingView 的 Length、Basis MA Type、Source、StdDev、Offset；前三个沿用原来的先后，均线类型与位移排在后面。
  inputs: [
    int('length', '长度', 20),
    float('mult', '标准差倍数', 2, 0.1, 10, 0.1),
    src(),
    maTypeInput('type', '均线类型', TV_MA_TYPES, 'sma'),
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
        line('upper', '上轨', edge(1), BLUE, { offset }),
        line('basis', '中轨', basis, ORANGE, { offset }),
        line('lower', '下轨', edge(-1), BLUE, { offset }),
      ],
      { bands: [{ upper: 'upper', lower: 'lower', color: 'rgba(60,134,216,0.08)' }] },
    )
  },
}
