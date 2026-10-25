// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { steppedPrices } from './axes'

describe('网格横线的自定步长', () => {
  it('价格范围里步长的整数倍，含端点', () => {
    expect(steppedPrices(9.5, 21, 5)).toEqual([10, 15, 20])
    expect(steppedPrices(0, 1, 0.25)).toEqual([0, 0.25, 0.5, 0.75, 1])
  })

  it('没给、不成立、范围倒了、线太多（超过 200 条）都返回 null，按刻度自动', () => {
    expect(steppedPrices(0, 10, null)).toBeNull()
    expect(steppedPrices(0, 10, 0)).toBeNull()
    expect(steppedPrices(0, 10, -1)).toBeNull()
    expect(steppedPrices(10, 0, 1)).toBeNull()
    expect(steppedPrices(0, Number.NaN, 1)).toBeNull()
    expect(steppedPrices(0, 1000, 1)).toBeNull()
    expect(steppedPrices(0, 200, 1)).toHaveLength(201)
  })
})
