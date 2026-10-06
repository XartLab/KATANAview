import { describe, expect, it } from 'vitest'
import { applyBarUpdate, heikinAshi, inferPrecision, normalizeBars, prependBars } from './bars'
import type { Bar } from './types'

const bar = (time: number, close: number, extra: Partial<Bar> = {}): Bar => ({ time, open: close, high: close, low: close, close, volume: 1, ...extra })

describe('K 线序列', () => {
  it('整理：按时间升序，同一时间只留最后一根', () => {
    expect(normalizeBars([bar(3, 3), bar(1, 1), bar(2, 2), bar(2, 22)]).map((item) => [item.time, item.close])).toEqual([[1, 1], [2, 22], [3, 3]])
  })

  it('往左补历史：只接比现有第一根更早的，返回补了几根', () => {
    const { bars, added } = prependBars([bar(5, 5), bar(6, 6)], [bar(3, 3), bar(4, 4), bar(5, 50)])
    expect(bars.map((item) => item.time)).toEqual([3, 4, 5, 6])
    expect(bars[2].close).toBe(5)
    expect(added).toBe(2)
  })

  it('实时更新：同一时间改最后一根，更新的追加，更旧的忽略', () => {
    const base = [bar(1, 1), bar(2, 2)]
    expect(applyBarUpdate(base, bar(2, 20))).toMatchObject({ kind: 'update' })
    expect(applyBarUpdate(base, bar(2, 20)).bars[1].close).toBe(20)
    expect(applyBarUpdate(base, bar(3, 3))).toMatchObject({ kind: 'append' })
    expect(applyBarUpdate(base, bar(1, 9))).toMatchObject({ kind: 'ignored' })
    expect(applyBarUpdate([], bar(1, 1))).toMatchObject({ kind: 'append' })
  })
})

describe('Heikin Ashi', () => {
  it('照公式：收 = OHLC 均值，开 = 上一根 HA 开收均值', () => {
    const ha = heikinAshi([
      { time: 1, open: 10, high: 12, low: 9, close: 11, volume: 1 },
      { time: 2, open: 11, high: 14, low: 10, close: 13, volume: 2 },
    ])
    expect(ha[0]).toMatchObject({ open: 10.5, close: 10.5, high: 12, low: 9 })
    expect(ha[1].close).toBe(12)
    expect(ha[1].open).toBe(10.5)
    expect(ha[1].high).toBe(14)
    expect(ha[1].low).toBe(10)
  })
})

describe('价格精度推断', () => {
  it('取数据里最多的小数位，上限 8', () => {
    expect(inferPrecision([bar(1, 2701.3), bar(2, 2701.42)])).toBe(2)
    expect(inferPrecision([bar(1, 0.000123456789)])).toBe(8)
    expect(inferPrecision([bar(1, 100)])).toBe(0)
    expect(inferPrecision([])).toBe(2)
  })
})
