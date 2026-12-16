// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { valueRuns } from './series-runs'

describe('序列图按连续有值的点分段（#2430 审查 P2）', () => {
  it('缺一天：前后各一段，不跨过缺口连起来', () => {
    expect(valueRuns([2, null, -2])).toEqual([[0], [2]])
    expect(valueRuns([1, 2, null, null, 3, 4, 5])).toEqual([
      [0, 1],
      [4, 5, 6],
    ])
  })

  it('头尾缺、全缺、不缺', () => {
    expect(valueRuns([null, 1, 2, null])).toEqual([[1, 2]])
    expect(valueRuns([null, null])).toEqual([])
    expect(valueRuns([])).toEqual([])
    expect(valueRuns([1, 2, 3])).toEqual([[0, 1, 2]])
  })

  it('不是有限数的（NaN、无穷）也当缺', () => {
    expect(valueRuns([1, Number.NaN, 2, Number.POSITIVE_INFINITY, 3])).toEqual([[0], [2], [4]])
  })
})
