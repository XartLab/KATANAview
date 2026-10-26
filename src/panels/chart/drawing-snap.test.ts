// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyValues } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { indicatorSnapValues } from './drawing-snap'

const study = (id: string, pane: string, values: (number | null)[]): StudyValues => ({ id, pane, values })

describe('indicatorSnapValues', () => {
  it('主图上各指标每条线在那根上的值都是候选', () => {
    expect(indicatorSnapValues([study('ma', 'main', [2]), study('bb', 'main', [20, 6])])).toEqual([2, 20, 6])
  })

  it('副图指标不算（绘图层只在主图）', () => {
    expect(indicatorSnapValues([study('rsi', 'rsi', [50])])).toEqual([])
  })

  it('没有值的线（预热期、序号越界）不是候选', () => {
    expect(indicatorSnapValues([study('ma', 'main', [null, Number.NaN])])).toEqual([])
  })
})
