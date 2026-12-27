// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Coords } from '../coords'
import { gannFixedIncrement } from './shift'

const coords = {
  timeToBarIndex: (t: number) => t,
  barIndexToTime: (i: number) => i,
} as unknown as Coords

describe('gannFixedIncrement：江恩固定步长越界与非有限防护', () => {
  it('负向超大柱距钳制在表头，不再索引 WE[-1] 产出 NaN', () => {
    const out = gannFixedIncrement(coords, { time: -20_000_000_000, price: 110 }, { time: 0, price: 100 })
    expect(Number.isFinite(out.time as number)).toBe(true)
    expect(out.time).toBe(-11_250_000_000)
    expect(out.price).toBeCloseTo(111.25, 10)
  })

  it('常规正负柱距对齐到江恩步长表，非有限价格不陷入死循环', () => {
    const up = gannFixedIncrement(coords, { time: 5, price: 105 }, { time: 0, price: 100 })
    expect(up.time).toBe(9)
    expect(up.price).toBeCloseTo(109, 10)

    const nonFinite = gannFixedIncrement(coords, { time: 5, price: Number.POSITIVE_INFINITY }, { time: 0, price: 100 })
    expect(nonFinite.price).toBe(Number.POSITIVE_INFINITY)
  })
})
