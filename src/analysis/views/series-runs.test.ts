// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { missingSpans, valueRuns } from './series-runs'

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

describe('缺档的日子：每条序列都没有值的点并成段', () => {
  it('倒数第二天缺：单独一段；只缺一条序列的点不算', () => {
    expect(missingSpans([[1, 2, null, 4]], 4)).toEqual([[2, 2]])
    expect(
      missingSpans(
        [
          [1, null, null, 4],
          [1, 2, null, 4],
        ],
        4,
      ),
    ).toEqual([[2, 2]])
  })

  it('连着缺的并成一段；开头一长段（存档开始以前）也是一段', () => {
    expect(missingSpans([[null, null, null, 1, null, 2]], 6)).toEqual([
      [0, 2],
      [4, 4],
    ])
  })

  it('不缺、全缺、没有序列', () => {
    expect(missingSpans([[1, 2]], 2)).toEqual([])
    expect(missingSpans([[null, Number.NaN]], 2)).toEqual([[0, 1]])
    expect(missingSpans([], 3)).toEqual([[0, 2]])
  })
})
