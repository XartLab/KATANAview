// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { snapPrice, snapPrices, WEAK_SNAP_PX } from './crosshair-snap'
import { SERIES_TYPES, type Bar } from './types'

// 价格轴：100 到 200 对 0 到 100 像素（价高在上），一格价格 = 一个像素。
const linear = (price: number) => 200 - price

const bar: Bar = { time: 0, open: 120, high: 150, low: 110, close: 140, volume: 1 }

describe('十字线吸附能吸哪些价', () => {
  it('画着开高低收的图型吸开高低收，高低柱吸高低，单值的线与面积只吸收盘', () => {
    expect(snapPrices(bar, 'candles')).toEqual([120, 150, 110, 140])
    expect(snapPrices(bar, 'bars')).toEqual([120, 150, 110, 140])
    expect(snapPrices(bar, 'highLow')).toEqual([150, 110])
    expect(snapPrices(bar, 'hlcArea')).toEqual([150, 110, 140])
    for (const type of ['columns', 'line', 'lineMarkers', 'step', 'area', 'baseline'] as const)
      expect(snapPrices(bar, type)).toEqual([140])
  })

  it('每种图型都有取法（新加图型时这里会红，逼着定它吸什么）；隐藏图型不画价格，定成不吸', () => {
    for (const type of SERIES_TYPES)
      if (type === 'hidden') expect(snapPrices(bar, type)).toEqual([])
      else expect(snapPrices(bar, type).length).toBeGreaterThan(0)
  })

  it('不是数的价（空着的那根）跳过', () => {
    expect(snapPrices({ ...bar, open: Number.NaN, high: Number.NaN }, 'candles')).toEqual([110, 140])
    expect(
      snapPrice(
        { ...bar, open: Number.NaN, high: Number.NaN, low: Number.NaN, close: Number.NaN },
        'candles',
        50,
        linear,
        'strong',
      ),
    ).toBeNull()
  })
})

describe('十字线吸附吸到哪个价', () => {
  it('关着：不吸', () => {
    expect(snapPrice(bar, 'candles', 60, linear, 'off')).toBeNull()
  })

  it('强：一律吸到离指针最近的一个，多远都吸', () => {
    // 指针在价 118 的位置：最近的是开盘 120。
    expect(snapPrice(bar, 'candles', linear(118), linear, 'strong')).toBe(120)
    // 在最高价上面很远的地方（价 190）：仍然吸到最高 150。
    expect(snapPrice(bar, 'candles', linear(190), linear, 'strong')).toBe(150)
    // 在最低价下面很远的地方（价 100）：吸到最低 110。
    expect(snapPrice(bar, 'candles', linear(100), linear, 'strong')).toBe(110)
    // 收盘 140 与最高 150 之间偏收盘这一边。
    expect(snapPrice(bar, 'candles', linear(144), linear, 'strong')).toBe(140)
    expect(snapPrice(bar, 'candles', linear(146), linear, 'strong')).toBe(150)
  })

  it('线类图型强吸附只会吸到收盘', () => {
    expect(snapPrice(bar, 'line', linear(111), linear, 'strong')).toBe(140)
    expect(snapPrice(bar, 'area', linear(190), linear, 'strong')).toBe(140)
  })

  it('弱：靠近（不到阈值）才吸，够不着就跟着指针', () => {
    expect(snapPrice(bar, 'candles', linear(150 + WEAK_SNAP_PX - 1), linear, 'weak')).toBe(150)
    expect(snapPrice(bar, 'candles', linear(110 - WEAK_SNAP_PX + 1), linear, 'weak')).toBe(110)
    // 刚好到阈值就不吸（阈值内才吸），再远更不吸。
    expect(snapPrice(bar, 'candles', linear(150 + WEAK_SNAP_PX), linear, 'weak')).toBeNull()
    expect(snapPrice(bar, 'candles', linear(190), linear, 'weak')).toBeNull()
    // 实体中间离开高低收都有一段：开盘 120 与收盘 140 的正中间（130）离哪个都是 10。
    expect(snapPrice(bar, 'candles', linear(130), linear, 'weak')).toBeNull()
  })

  it('弱吸附的距离可调：半径 20 时 15px 吸、25px 不吸；半径 5 时 8px 不吸；强不看它', () => {
    expect(snapPrice(bar, 'candles', linear(150 + 15), linear, 'weak', 20)).toBe(150)
    expect(snapPrice(bar, 'candles', linear(150 + 25), linear, 'weak', 20)).toBeNull()
    expect(snapPrice(bar, 'candles', linear(150 + 25), linear, 'weak', 60)).toBe(150)
    expect(snapPrice(bar, 'candles', linear(150 + 8), linear, 'weak', 5)).toBeNull()
    expect(snapPrice(bar, 'candles', linear(190), linear, 'strong', 5)).toBe(150)
  })

  it('距离按像素算，不按价差：对数价格轴上，价差近的不一定像素近', () => {
    const log = (price: number) => -30 * Math.log(price)
    const wide: Bar = { time: 0, open: 1, high: 100, low: 0.5, close: 2, volume: 1 }
    // 指针在价 30：价差上离收盘 2 比离最高 100 近（28 对 70），像素上离最高近得多（36 对 81）。
    expect(Math.abs(30 - 2)).toBeLessThan(Math.abs(30 - 100))
    expect(Math.abs(log(30) - log(100))).toBeLessThan(Math.abs(log(30) - log(2)))
    expect(snapPrice(wide, 'candles', log(30), log, 'strong')).toBe(100)
  })

  it('反转的价格轴一样', () => {
    const inverted = (price: number) => price - 100
    expect(snapPrice(bar, 'candles', inverted(111), inverted, 'strong')).toBe(110)
    expect(snapPrice(bar, 'candles', inverted(149), inverted, 'weak')).toBe(150)
  })

  it('离得一样近的取开高低收里排在前面的', () => {
    // 开盘 120 与最低 110 的正中间。
    expect(snapPrice(bar, 'candles', linear(115), linear, 'strong')).toBe(120)
  })

  it('价格轴还没有范围（坐标不是有限的数）时不吸', () => {
    expect(snapPrice(bar, 'candles', 50, () => Number.NaN, 'strong')).toBeNull()
  })
})
