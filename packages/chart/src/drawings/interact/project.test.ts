// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Coords, OHLC } from '../coords'
import { magnetSnap } from './project'

const sampleBar: OHLC = { time: 1000, open: 100, high: 110, low: 90, close: 105, volume: 1 }

describe('magnetSnap：过滤非有限值且不混用像素距离与价格距离', () => {
  it('忽略 NaN/Infinity 指标候选，且不让无法投影到对数轴的候选靠价格差抢赢屏幕更近的 OHLC', () => {
    const coords = {
      barAt: () => sampleBar,
      indicatorValuesAt: () => [Number.NaN, Number.POSITIVE_INFINITY, -1],
      // 模拟对数坐标：非正数返回 null；有效价格 100 -> y=200，光标 101 -> y=195（距 100 仅 5px）
      priceToY: (p: number) => (p > 0 ? 400 - p * 2 : null),
    } as unknown as Coords

    const snapped = magnetSnap({ time: 1000, price: 101 }, coords, 'weak', true, true, 20)
    expect(snapped).toEqual({ time: 1000, price: 100 })
  })

  it('若屏幕投影有效但所有候选都超出 weakRadius，弱磁吸返回 null', () => {
    const coords = {
      barAt: () => sampleBar,
      indicatorValuesAt: () => [],
      priceToY: (p: number) => 500 - p * 2,
    } as unknown as Coords

    expect(magnetSnap({ time: 1000, price: 150 }, coords, 'weak', false, true, 20)).toBeNull()
    expect(magnetSnap({ time: 1000, price: 150 }, coords, 'strong', false, true, 20)).toEqual({
      time: 1000,
      price: 110,
    })
  })
})
