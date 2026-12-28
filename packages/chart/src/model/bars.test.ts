// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  applyBarUpdate,
  heikinAshi,
  indexOfTime,
  inferPrecision,
  normalizeBars,
  prependBars,
  updateBarsInPlace,
} from './bars'
import type { Bar } from './types'

const bar = (time: number, close: number, extra: Partial<Bar> = {}): Bar => ({
  time,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
  ...extra,
})

describe('K 线序列', () => {
  it('整理：按时间升序；时间相同的是几根柱，保持给的先后', () => {
    expect(normalizeBars([bar(3, 3), bar(1, 1), bar(2, 2), bar(2, 22)]).map((item) => [item.time, item.close])).toEqual(
      [
        [1, 1],
        [2, 2],
        [2, 22],
        [3, 3],
      ],
    )
  })

  it('原地更新：跟拷贝版同一套规则（种类和结果一样），改的是传进来的那个数组，不拷贝', () => {
    const cases: [number, number, 'append' | 'replace' | undefined][] = [
      [2, 20, undefined],
      [3, 3, undefined],
      [1, 9, undefined],
      [2, 3, 'append'],
      [3, 4, 'replace'],
      [1, 5, 'append'],
      [0, 5, 'replace'],
      [1, 5, 'replace'],
    ]
    for (const [time, close, kind] of cases) {
      const copied = applyBarUpdate([bar(1, 1), bar(2, 2)], bar(time, close), kind)
      const target = [bar(1, 1), bar(2, 2)]
      const same = target
      expect(updateBarsInPlace(target, bar(time, close), kind)).toBe(copied.kind)
      expect(target).toBe(same)
      expect(target.map((item) => [item.time, item.close])).toEqual(copied.bars.map((item) => [item.time, item.close]))
    }
    const empty: ReturnType<typeof bar>[] = []
    expect(updateBarsInPlace(empty, bar(1, 1), 'replace')).toBe('append')
    expect(empty).toHaveLength(1)
  })

  it('改前面收完的一根：back 往回数几根，时间对不上的忽略；两种做法一样', () => {
    const list = () => [bar(1, 1), bar(2, 2), bar(2, 3)]
    const target = list()
    expect(updateBarsInPlace(target, bar(2, 9), 'replace', 1)).toBe('update')
    expect(target.map((item) => item.close)).toEqual([1, 9, 3])
    expect(applyBarUpdate(list(), bar(2, 9), 'replace', 1).bars.map((item) => item.close)).toEqual([1, 9, 3])
    expect(updateBarsInPlace(target, bar(2, 7), 'replace', 2)).toBe('ignored')
    expect(updateBarsInPlace(target, bar(1, 7), 'replace', 3)).toBe('ignored')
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

  it('实时更新：说明了新开还是改最后一根时照做，同一时间也能新开一根', () => {
    const base = [bar(1, 1), bar(2, 2)]
    expect(applyBarUpdate(base, bar(2, 3), 'append').bars.map((item) => [item.time, item.close])).toEqual([
      [1, 1],
      [2, 2],
      [2, 3],
    ])
    expect(applyBarUpdate(base, bar(3, 4), 'replace').bars.map((item) => [item.time, item.close])).toEqual([
      [1, 1],
      [3, 4],
    ])
    expect(applyBarUpdate(base, bar(1, 5), 'append')).toMatchObject({ kind: 'ignored' })
    expect(applyBarUpdate(base, bar(0, 5), 'replace')).toMatchObject({ kind: 'ignored' })
    expect(applyBarUpdate(base, bar(1, 5), 'replace')).toMatchObject({ kind: 'update' })
    expect(applyBarUpdate([], bar(1, 1), 'replace')).toMatchObject({ kind: 'append' })
  })

  it('按时间找序号：时间相同的几根取第一根', () => {
    const bars = [bar(1, 1), bar(2, 2), bar(2, 3), bar(2, 4), bar(5, 5)]
    expect(indexOfTime(bars, 2)).toBe(1)
    expect(indexOfTime(bars, 5)).toBe(4)
    expect(indexOfTime(bars, 1)).toBe(0)
    expect(indexOfTime(bars, 3)).toBe(-1)
    expect(indexOfTime([], 3)).toBe(-1)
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
