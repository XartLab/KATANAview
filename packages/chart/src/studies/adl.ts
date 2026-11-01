// SPDX-License-Identifier: AGPL-3.0-only
import { cols, CYAN, line, out, safe, ta } from './study-kit'
import type { StudyDef } from './types'

export const ADL: StudyDef = {
  id: 'adl',
  title: 'ADL · Accumulation/Distribution Line',
  short: 'ADL',
  overlay: false,
  precision: 0,
  inputs: [],
  compute: (bars) => {
    const { high, low, close, volume } = cols(bars)
    return out([
      line(
        'adl',
        'ADL',
        safe(() => ta.ad(high, low, close, volume), bars.length),
        CYAN,
      ),
    ])
  },
}
