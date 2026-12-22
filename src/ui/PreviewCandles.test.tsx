// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { movingAverage } from './PreviewCandles'

describe('日 K 的均线', () => {
  it('第 i 根是它与前 n−1 根收盘的平均；不够 n 根是 null', () => {
    expect(movingAverage([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4])
    expect(movingAverage([1, 2], 5)).toEqual([null, null])
  })
})
