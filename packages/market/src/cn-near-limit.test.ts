// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { nearGap, nearMinute, nearTrail, readNearTrail } from './cn-near-limit'

describe('离涨停还差多少', () => {
  it('分钟从 09:30 数起，午休不占；盘外的不算', () => {
    expect(['09:30', '11:30', '13:00', '13:01', '15:00'].map(nearMinute)).toEqual([0, 120, 120, 121, 240])
    expect(['09:25', '12:00', '15:01'].map(nearMinute)).toEqual([null, null, null])
  })

  it('在涨停价上是 0；差一分钱也不会被四舍五入成 0', () => {
    expect(nearGap(11, 11)).toBe(0)
    expect(nearGap(10.9, 11)).toBe(0.92)
    expect(nearGap(1099.99, 1100)).toBe(0.01)
  })

  it('一直封着、一直远的分钟不重复记，离开之前的 3 分钟照写；炸开、走远都各记一个点', () => {
    const prices = [9, 9.1, 10.8, 11, 11, 11, 11, 11, 10.9, 10.9, 11, 11].map((price, minute) => ({
      minute,
      price,
      amount: minute,
    }))
    const trail = nearTrail(prices, 11)
    expect(trail).toEqual([
      [0, null, 0],
      [1, null, 1],
      [2, 1.85, 2],
      [3, 0, 3],
      [5, 0, 5],
      [6, 0, 6],
      [7, 0, 7],
      [8, 0.92, 8],
      [9, 0.92, 9],
      [10, 0, 10],
    ])
    expect(readNearTrail(JSON.stringify(trail))).toEqual(trail)
  })

  it('读不懂的文字当没有', () => {
    expect(readNearTrail('oops')).toEqual([])
    expect(readNearTrail(null)).toEqual([])
    expect(readNearTrail('[["a",1,2],[3,"x",null]]')).toEqual([[3, null, null]])
  })
})
