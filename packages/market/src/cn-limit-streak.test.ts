// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { limitStreaks } from './cn-limit-streak'
import vectors from './cn-limits.vectors.json'

describe('连板数（金样例，TSP pipeline.py:927-990 口径）', () => {
  it.each(vectors.streaks)('$name', ({ closes, noLimit, priceLimitPercent, limitUpStreak, limitDownStreak }) => {
    const percents = noLimit.map((skip) => (skip ? null : priceLimitPercent))
    expect(limitStreaks(closes, percents, 0.01)).toEqual({ up: limitUpStreak, down: limitDownStreak })
  })

  it('收盘离涨停价不足半个价位（浮点毛刺）算涨停；差过半个价位不算', () => {
    // 前收 10，10% 涨停价 11.00；容差 0.005：10.996 算涨停，10.99 不算。
    expect(limitStreaks([10, 10.996], [10, 10], 0.01).up).toEqual([0, 1])
    expect(limitStreaks([10, 10.99], [10, 10], 0.01).up).toEqual([0, 0])
  })

  it('第一根没有前收，不算涨停也不算跌停', () => {
    expect(limitStreaks([10], [10], 0.01)).toEqual({ up: [0], down: [0] })
  })

  it('前收缺失或收盘缺失时连板清零', () => {
    expect(limitStreaks([10, 11, null, 12.1], [10, 10, 10, 10], 0.01)).toEqual({ up: [0, 1, 0, 0], down: [0, 0, 0, 0] })
  })
})
