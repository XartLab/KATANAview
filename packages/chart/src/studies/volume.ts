// SPDX-License-Identifier: AGPL-3.0-only
import { AMBER, int, line, n, out, safe, ta, UP } from './study-kit'
import type { Plot, Series, StudyDef } from './types'

export const VOLUME: StudyDef = {
  id: 'volume',
  title: 'Volume',
  short: 'Vol',
  overlay: false,
  precision: null,
  inputs: [int('ma', 'MA length (0 = off)', 20, 0, 500)],
  compute: (bars, inputs) => {
    const volume: Series = bars.map((bar) => bar.volume)
    const plots: Plot[] = [
      {
        key: 'volume',
        title: 'Volume',
        kind: 'histogram',
        values: volume,
        color: UP,
        colors: bars.map((bar) => (bar.close >= bar.open ? 'rgba(91,211,107,0.55)' : 'rgba(255,90,90,0.55)')),
      },
    ]
    if (n(inputs, 'ma') > 0)
      plots.push(
        line(
          'ma',
          'Volume MA',
          safe(
            () =>
              ta.sma(
                bars.map((bar) => bar.volume),
                n(inputs, 'ma'),
              ),
            bars.length,
          ),
          AMBER,
        ),
      )
    return out(plots)
  },
}
