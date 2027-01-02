// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { reliefOf, scaleOf, stepOf, ticksOf } from './map-model'

const cell = (net: number, trades = 3) => ({ net, trades, drawdown: 0 })

describe('参数地图的尺', () => {
  it('一格取整数的钱', () => {
    expect(stepOf(3000, 12)).toBe(250)
    expect(stepOf(1, 10)).toBeCloseTo(0.1)
    expect(stepOf(7000, 12)).toBe(1000)
  })

  it('个别亏得离谱的格子不把别处压平，落在尺底', () => {
    const cells = [cell(-90000), ...Array.from({ length: 40 }, (_, index) => cell(index * 10 - 100))]
    const scale = scaleOf(cells)
    expect(scale.high).toBe(290)
    expect(scale.low).toBeGreaterThan(-200)
    expect(reliefOf(-90000, scale)).toBe(0)
    expect(reliefOf(290, scale)).toBe(1)
  })

  it('一笔没成交和跑不出的不算', () => {
    const scale = scaleOf([cell(9999, 0), null, undefined, cell(10), cell(20)])
    expect([scale.low, scale.high]).toEqual([10, 20])
  })

  it('全都一样、或者什么都还没有时也有尺', () => {
    expect(scaleOf([cell(50), cell(50)])).toMatchObject({ low: 0, high: 50 })
    expect(scaleOf([])).toEqual({ low: -1, high: 1, step: 0.5 })
  })

  it('刻度从低到高，都在尺里', () => {
    expect(ticksOf({ low: -120, high: 210, step: 100 })).toEqual([-100, 0, 100, 200])
  })
})
