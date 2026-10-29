// SPDX-License-Identifier: AGPL-3.0-only
import { AMBER, cols, float, n, out, safe, ta } from './study-kit'
import type { StudyDef } from './types'

export const PSAR: StudyDef = {
  id: 'psar',
  title: '抛物线 SAR',
  short: 'SAR',
  overlay: true,
  precision: null,
  inputs: [float('step', '加速因子', 0.02, 0.001, 1, 0.001), float('max', '最大值', 0.2, 0.01, 1, 0.01)],
  compute: (bars, inputs) => {
    const { high, low } = cols(bars)
    return out([
      {
        key: 'sar',
        title: 'SAR',
        kind: 'circles',
        values: safe(() => ta.psar(high, low, n(inputs, 'step'), n(inputs, 'max')), bars.length),
        color: AMBER,
      },
    ])
  },
}
