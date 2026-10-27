// SPDX-License-Identifier: AGPL-3.0-only
import { cols, CYAN, int, level, line, MUTED, n, out, safe, ta } from './study-kit'
import type { StudyDef } from './types'

export const CCI: StudyDef = {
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
}
