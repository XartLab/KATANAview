// SPDX-License-Identifier: AGPL-3.0-only
import { float, int, MUTED, ORANGE } from './study-kit'
import type { StudyDef } from './types'
import { volumeSpike } from './volume-spike'

export const VOLUME_SPIKE: StudyDef = {
  id: 'volume-spike',
  title: '成交量异动',
  short: '量异动',
  overlay: false,
  precision: 2,
  inputs: [
    int('length', '回看根数', 20, 2, 500),
    float('threshold', '阈值（z）', 2.5, 0.1, 10, 0.1),
    {
      key: 'position',
      label: '标记位置',
      type: 'enum',
      default: 'above',
      options: [
        ['above', 'K 线上方'],
        ['below', 'K 线下方'],
      ],
      legend: false,
    },
    { key: 'histogram', label: '副图画 z 柱', type: 'bool', default: true, legend: false },
  ],
  compute: (bars, inputs) => volumeSpike(bars, inputs, { spike: ORANGE, normal: MUTED, level: MUTED }),
}
