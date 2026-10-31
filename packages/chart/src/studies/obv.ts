// SPDX-License-Identifier: AGPL-3.0-only
import { BLUE, cols, line, out, safe, ta } from './study-kit'
import type { StudyDef } from './types'

export const OBV: StudyDef = {
  id: 'obv',
  title: 'OBV · On Balance Volume',
  short: 'OBV',
  overlay: false,
  precision: 0,
  inputs: [],
  compute: (bars) => {
    const { close, volume } = cols(bars)
    return out([
      line(
        'obv',
        'OBV',
        safe(() => ta.obv(close, volume), bars.length),
        BLUE,
      ),
    ])
  },
}
