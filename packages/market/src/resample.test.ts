import { describe, expect, it } from 'vitest'
import type { Bar } from '@katanaview/chart'
import { aggregateBars, bucketStart, createLiveAggregator } from './resample'

const MIN = 60_000
const bar = (time: number, open: number, high: number, low: number, close: number, volume = 1): Bar => ({ time, open, high, low, close, volume })

describe('周期合成', () => {
  it('分钟桶按 epoch 对齐：45 分钟一天正好 32 个', () => {
    expect(bucketStart(Date.parse('2026-10-06T00:44:00Z'), { kind: 'minutes', size: 45 })).toBe(Date.parse('2026-10-06T00:00:00Z'))
    expect(bucketStart(Date.parse('2026-10-06T00:45:00Z'), { kind: 'minutes', size: 45 })).toBe(Date.parse('2026-10-06T00:45:00Z'))
  })

  it('月桶：季度从 1、4、7、10 月开始，年从 1 月开始', () => {
    expect(bucketStart(Date.parse('2026-11-01T00:00:00Z'), { kind: 'months', size: 3 })).toBe(Date.parse('2026-10-01T00:00:00Z'))
    expect(bucketStart(Date.parse('2026-11-01T00:00:00Z'), { kind: 'months', size: 12 })).toBe(Date.parse('2026-01-01T00:00:00Z'))
  })

  it('合并：开取第一根、收取最后一根、高低取极值、量相加；开头不完整的桶丢掉', () => {
    const base = [
      bar(1 * MIN, 9, 9, 9, 9),
      bar(2 * MIN, 10, 12, 9, 11, 2), bar(3 * MIN, 11, 13, 10, 12, 3),
      bar(4 * MIN, 12, 12, 8, 9, 4),
    ]
    expect(aggregateBars(base, { kind: 'minutes', size: 2 })).toEqual([
      bar(2 * MIN, 10, 13, 9, 12, 5),
      bar(4 * MIN, 12, 12, 8, 9, 4),
    ])
  })

  it('主动买入量一起相加；有一根没有就整桶不带', () => {
    const withBuy = [{ ...bar(2 * MIN, 1, 1, 1, 1, 2), buyVolume: 1 }, { ...bar(3 * MIN, 1, 1, 1, 1, 3), buyVolume: 2 }]
    expect(aggregateBars(withBuy, { kind: 'minutes', size: 2 })[0].buyVolume).toBe(3)
    expect(aggregateBars([withBuy[0], bar(3 * MIN, 1, 1, 1, 1)], { kind: 'minutes', size: 2 })[0].buyVolume).toBeUndefined()
  })

  it('实时：同一桶里的基础 K 线反复更新，合成结果跟着变', () => {
    const live = createLiveAggregator({ kind: 'minutes', size: 2 })
    expect(live(bar(2 * MIN, 10, 11, 10, 11, 1))).toEqual(bar(2 * MIN, 10, 11, 10, 11, 1))
    expect(live(bar(2 * MIN, 10, 12, 10, 12, 2))).toEqual(bar(2 * MIN, 10, 12, 10, 12, 2))
    expect(live(bar(3 * MIN, 12, 14, 11, 13, 3))).toEqual(bar(2 * MIN, 10, 14, 10, 13, 5))
    expect(live(bar(4 * MIN, 13, 13, 13, 13, 1))).toEqual(bar(4 * MIN, 13, 13, 13, 13, 1))
  })
})
