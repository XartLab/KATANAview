// SPDX-License-Identifier: AGPL-3.0-only
import { float, int, MUTED, ORANGE } from './study-kit'
import type { StudyDef } from './types'
import { volumeSpike } from './volume-spike'

export const VOLUME_SPIKE: StudyDef = {
  id: 'volume-spike',
  title: 'Volume spike detector',
  short: 'Vol Spike',
  overlay: false,
  precision: 2,
  inputs: [
    int('length', 'Lookback bars', 20, 2, 500),
    float('threshold', 'Threshold (z)', 2.5, 0.1, 10, 0.1),
    {
      key: 'position',
      label: 'Marker position',
      type: 'enum',
      default: 'above',
      options: [
        ['above', 'Above bar'],
        ['below', 'Below bar'],
      ],
      legend: false,
    },
    { key: 'histogram', label: 'Plot z histogram in pane', type: 'bool', default: true, legend: false },
  ],
  compute: (bars, inputs) => volumeSpike(bars, inputs, { spike: ORANGE, normal: MUTED, level: MUTED }),
}
