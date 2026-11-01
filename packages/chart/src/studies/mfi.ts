// SPDX-License-Identifier: AGPL-3.0-only
import { cols, int, level, line, MUTED, n, out, PINK, safe, ta } from './study-kit'
import type { StudyDef } from './types'

export const MFI: StudyDef = {
  id: 'mfi',
  title: 'MFI · Money Flow Index',
  short: 'MFI',
  overlay: false,
  precision: 2,
  inputs: [
    int('length', 'Length', 14),
    level('upper', 'Overbought', 80, 0, 100),
    level('lower', 'Oversold', 20, 0, 100),
  ],
  compute: (bars, inputs) => {
    const { high, low, close, volume } = cols(bars)
    return out(
      [
        line(
          'mfi',
          'MFI',
          safe(() => ta.mfi(high, low, close, volume, n(inputs, 'length')), bars.length),
          PINK,
        ),
      ],
      {
        levels: [
          { value: n(inputs, 'upper'), color: MUTED, dashed: true },
          { value: n(inputs, 'lower'), color: MUTED, dashed: true },
        ],
        levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(217,82,124,0.06)' }],
      },
    )
  },
}
