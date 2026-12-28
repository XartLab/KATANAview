// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Drawing } from '../types'
import { positionLevels, reversePosition } from './position'

const long = {
  id: 'p',
  kind: 'long-position',
  points: [
    { time: 1, price: 100 },
    { time: 2, price: 100 },
  ],
  style: { color: '#fff', width: 1, stopLevel: 5, profitLevel: 10 },
} as Drawing

describe('多空反转（照 TradingView 的 Reverse：目标变止损，止损变目标）', () => {
  it('多头 100 进、目标 110、止损 95 → 空头：止损 110、目标 95，两块区域的价位不动', () => {
    const short = reversePosition(long, 0.01)!
    expect(short.kind).toBe('short-position')
    expect(positionLevels(short, 0.01)).toEqual({ stop: 10, profit: 5 })
    // 空头：目标 = 100 − 5 = 95，止损 = 100 + 10 = 110。
    expect(reversePosition(short, 0.01)).toEqual(long)
  })

  it('没存偏移的旧仓位先按点距补上；别的种类不反转', () => {
    const legacy = {
      ...long,
      points: [long.points[0], { time: 2, price: 103 }],
      style: { color: '#fff', width: 1 },
    } as Drawing
    expect(positionLevels(reversePosition(legacy, 0.01)!, 0.01)).toEqual({ stop: 3, profit: 3 })
    expect(reversePosition({ ...long, kind: 'trend-line' } as Drawing, 0.01)).toBeNull()
  })
})
