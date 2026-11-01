// SPDX-License-Identifier: AGPL-3.0-only
import { out, signColors, UP } from './study-kit'
import type { Series, StudyDef } from './types'

export const BALANCE_OF_POWER: StudyDef = {
  id: 'balance-of-power',
  title: 'Balance of Power',
  short: 'BOP',
  overlay: false,
  precision: 3,
  inputs: [],
  compute: (bars) => {
    const values: Series = bars.map((bar) => (bar.high === bar.low ? 0 : (bar.close - bar.open) / (bar.high - bar.low)))
    return out([{ key: 'bop', title: 'BOP', kind: 'histogram', values, color: UP, colors: signColors(values) }], {
      levels: [{ value: 0, color: 'rgba(237,230,214,0.2)' }],
    })
  },
}
