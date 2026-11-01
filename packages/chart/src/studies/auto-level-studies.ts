// SPDX-License-Identifier: AGPL-3.0-only
import { autoFibExtension, autoFibRetracement, autoKeyLevels, FIB_EXTRA, visibleAveragePrice } from './auto-levels'
import type { StudyDef, StudyInput } from './types'

// 自动画线类（#677）：算法与出处在 auto-levels.ts。
const flag = (key: string, label: string, value: boolean, legend = false): StudyInput => ({
  key,
  label,
  type: 'bool',
  default: value,
  legend,
})

const FIB_INPUTS: StudyInput[] = [
  { key: 'depth', label: 'Depth', type: 'int', default: 10, min: 2, max: 500 },
  { key: 'deviation', label: 'Deviation', type: 'float', default: 3, min: 0, max: 100, step: 0.5 },
  flag('reverse', 'Reverse', false),
  flag('extendLeft', 'Extend left', false),
  flag('showLevels', 'Show levels', true),
  flag('showPrices', 'Show prices', true),
  ...FIB_EXTRA.map((extra) => flag(`level${extra}`, `Draw ${extra}`, false)),
]

export const AUTO_LEVEL_STUDIES: readonly StudyDef[] = [
  {
    id: 'auto-fib-retracement',
    title: 'Auto Fib Retracement',
    short: 'Auto Fib Retracement',
    overlay: true,
    precision: null,
    inputs: FIB_INPUTS,
    compute: autoFibRetracement,
  },
  {
    id: 'auto-fib-extension',
    title: 'Auto Fib Extension',
    short: 'Auto Fib Extension',
    overlay: true,
    precision: null,
    inputs: FIB_INPUTS,
    compute: autoFibExtension,
  },
  {
    id: 'auto-key-levels',
    title: 'Auto Key Levels',
    short: 'Key levels',
    overlay: true,
    precision: null,
    inputs: [
      { key: 'pivotLength', label: 'Pivot bars each side', type: 'int', default: 20, min: 1, max: 500 },
      { key: 'maxLevels', label: 'Max levels', type: 'int', default: 6, min: 1, max: 50 },
    ],
    compute: autoKeyLevels,
  },
  {
    id: 'visible-average-price',
    title: 'Visible Average Price',
    short: 'Visible avg price',
    overlay: true,
    precision: null,
    range: 'visible',
    inputs: [
      { key: 'source', label: 'Source', type: 'source', default: 'close' },
      { key: 'width', label: 'Line width', type: 'int', default: 2, min: 1, max: 4, legend: false },
      flag('priceLine', 'Show on price scale', true),
    ],
    compute: (bars, inputs, env) => visibleAveragePrice(bars, inputs, env.visible),
  },
]
