// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyData } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { indicatorSnapValues } from './drawing-snap'

const study = (id: string, pane: string, plots: (number | null)[][]): StudyData => ({
  id,
  pane,
  precision: 2,
  plots: plots.map((values, i) => ({ key: `p${i}`, title: `p${i}`, values })),
})

describe('indicatorSnapValues', () => {
  it('主图上各指标每条线在那根上的值都是候选', () => {
    const studies = [
      study('ma', 'main', [[1, 2, 3]]),
      study('bb', 'main', [
        [10, 20, 30],
        [5, 6, 7],
      ]),
    ]
    expect(indicatorSnapValues(studies, 1)).toEqual([2, 20, 6])
  })

  it('副图指标不算（绘图层只在主图）', () => {
    expect(indicatorSnapValues([study('rsi', 'rsi', [[40, 50]])], 1)).toEqual([])
  })

  it('没有值的根（预热期、序号越界）没有候选', () => {
    const studies = [study('ma', 'main', [[null, 2]])]
    expect(indicatorSnapValues(studies, 0)).toEqual([])
    expect(indicatorSnapValues(studies, 5)).toEqual([])
  })
})
