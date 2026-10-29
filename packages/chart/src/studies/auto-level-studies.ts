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
  { key: 'depth', label: '回看深度（Depth）', type: 'int', default: 10, min: 2, max: 500 },
  { key: 'deviation', label: '偏离倍数（Deviation）', type: 'float', default: 3, min: 0, max: 100, step: 0.5 },
  flag('reverse', '反转（Reverse）', false),
  flag('extendLeft', '往左延长', false),
  flag('showLevels', '写层级', true),
  flag('showPrices', '写价格', true),
  ...FIB_EXTRA.map((extra) => flag(`level${extra}`, `画 ${extra}`, false)),
]

export const AUTO_LEVEL_STUDIES: readonly StudyDef[] = [
  {
    id: 'auto-fib-retracement',
    title: '自动斐波那契回撤（Auto Fib Retracement）',
    short: '自动斐波回撤',
    overlay: true,
    precision: null,
    inputs: FIB_INPUTS,
    compute: autoFibRetracement,
  },
  {
    id: 'auto-fib-extension',
    title: '自动斐波那契扩展（Auto Fib Extension）',
    short: '自动斐波扩展',
    overlay: true,
    precision: null,
    inputs: FIB_INPUTS,
    compute: autoFibExtension,
  },
  {
    id: 'auto-key-levels',
    title: '自动关键价位（Auto Key Levels）',
    short: '关键价位',
    overlay: true,
    precision: null,
    inputs: [
      { key: 'pivotLength', label: '枢轴左右各几根', type: 'int', default: 20, min: 1, max: 500 },
      { key: 'maxLevels', label: '最多几条', type: 'int', default: 6, min: 1, max: 50 },
    ],
    compute: autoKeyLevels,
  },
  {
    id: 'visible-average-price',
    title: '可见区均价（Visible Average Price）',
    short: '可见区均价',
    overlay: true,
    precision: null,
    range: 'visible',
    inputs: [
      { key: 'source', label: '来源', type: 'source', default: 'close' },
      { key: 'width', label: '线宽', type: 'int', default: 2, min: 1, max: 4, legend: false },
      flag('priceLine', '价格轴上标出', true),
    ],
    compute: (bars, inputs, env) => visibleAveragePrice(bars, inputs, env.visible),
  },
]
