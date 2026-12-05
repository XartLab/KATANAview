// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { limitStreaks } from './cn-limit-streak'
import vectors from './cn-limits.vectors.json'

describe('连板数（金样例，TSP pipeline.py:927-990 口径）', () => {
  it.each(vectors.streaks)('$name', ({ closes, noLimit, priceLimitPercent, limitUpStreak, limitDownStreak }) => {
    const percents = noLimit.map((skip) => (skip ? null : priceLimitPercent))
    expect(limitStreaks(closes, percents, 0.01)).toEqual({ up: limitUpStreak, down: limitDownStreak })
  })

  it('除权日用数据源给的前收参考价：前收 20、参考价 10，次日 11 是涨停而不是跌停', () => {
    expect(limitStreaks([20, 11], [10, 10], 0.01, [null, 10])).toEqual({ up: [0, 1], down: [0, 0] })
    // 不给参考价时退回收盘价，这时 11 相对 20 是跌停，说明参考价是必需的。
    expect(limitStreaks([20, 11], [10, 10], 0.01)).toEqual({ up: [0, 0], down: [0, 1] })
  })

  it('参考价那一项是 null 或不大于 0 时退回用前一根收盘价', () => {
    expect(limitStreaks([10, 11], [10, 10], 0.01, [null, null]).up).toEqual([0, 1])
    expect(limitStreaks([10, 11], [10, 10], 0.01, [null, 0]).up).toEqual([0, 1])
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
