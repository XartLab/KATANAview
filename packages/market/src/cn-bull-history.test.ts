// SPDX-License-Identifier: AGPL-3.0-only
// 历史牛股的纯函数（#2729）。cn-bull-history.vectors.json 是手算的金样例：每一组的复权指数、每个基准日的窗口与涨幅都按文件头的口径逐日算过，
// 覆盖重叠段、停牌、除权、新股、恰在边界、进行中（PIT）、存档缺口、同高、涨停与连板。
import { describe, expect, it } from 'vite-plus/test'
import { bullSegments, bullTheme, rankBullSegments, type BullSegment, type BullSeries } from './cn-bull-history'
import vectors from './cn-bull-history.vectors.json'

type Vector = {
  name: string
  days: number
  end?: number
  maxSegments?: number
  ipoSkip?: number
  stored?: boolean[]
  close: (number | null)[]
  prev: (number | null)[]
  limitUp: boolean[]
  expected: Omit<BullSegment, 'baseDate' | 'startDate' | 'peakDate'>[]
}

const dateOf = (at: number) => `2026-03-${String(at + 1).padStart(2, '0')}`

function seriesOf(vector: Pick<Vector, 'close' | 'prev' | 'limitUp' | 'stored'>): BullSeries {
  return {
    dates: vector.close.map((_, at) => dateOf(at)),
    stored: vector.stored ?? vector.close.map(() => true),
    close: Float64Array.from(vector.close, (value) => value ?? Number.NaN),
    prev: Float64Array.from(vector.prev, (value) => value ?? Number.NaN),
    limitUp: vector.limitUp,
  }
}

describe('历史牛股：一只票的最大涨幅段', () => {
  it.each(vectors as Vector[])('$name', (vector) => {
    const result = bullSegments(seriesOf(vector), vector.days, {
      ...(vector.end === undefined ? {} : { end: vector.end }),
      ...(vector.maxSegments === undefined ? {} : { maxSegments: vector.maxSegments }),
      ipoSkip: vector.ipoSkip ?? 0,
    })
    expect(result.map(({ baseDate, startDate, peakDate, gain, ...rest }) => ({ ...rest, gain }))).toEqual(
      vector.expected.map((segment) => ({ ...segment, gain: expect.closeTo(segment.gain, 9) as unknown as number })),
    )
    for (const segment of result) {
      expect([segment.baseDate, segment.startDate, segment.peakDate]).toEqual([
        dateOf(segment.base),
        dateOf(segment.start),
        dateOf(segment.peak),
      ])
    }
  })

  it('默认剔除新股的前 20 个交易日：上市第 20 天以内的涨幅不进段', () => {
    const close = [null, ...Array.from({ length: 22 }, (_, at) => 10 + at)]
    const prev = [null, 10, ...close.slice(1, -1)]
    const series = seriesOf({ close, prev, limitUp: close.map(() => false) })
    const [segment] = bullSegments(series, 2)
    // 首日在下标 1，自己的第 21 个交易日在下标 21：那天才能当基准日。
    expect(segment.base).toBe(21)
  })

  it('单调队列跟逐个基准日硬算的结果一致（随机的停牌、缺档、除权）', () => {
    let seed = 7
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return seed / 2_147_483_648
    }
    for (let round = 0; round < 60; round++) {
      const length = 40 + Math.floor(random() * 40)
      const stored = Array.from({ length }, () => random() > 0.05)
      const close: (number | null)[] = []
      const prev: (number | null)[] = []
      let last = 10
      for (let at = 0; at < length; at++) {
        const suspended = random() < 0.08
        const reference = random() < 0.03 ? last / 2 : last
        const next = Math.max(1, reference * (1 + (random() - 0.48) * 0.2))
        close.push(suspended ? null : next)
        prev.push(suspended ? null : reference)
        if (!suspended) last = next
      }
      const series = seriesOf({ close, prev, limitUp: close.map(() => false), stored })
      for (const days of [3, 10]) {
        const fast = bullSegments(series, days, { ipoSkip: 0, maxSegments: 1 })
        const slow = bruteBest(series, days)
        expect(fast[0]?.gain ?? null).toBe(slow)
      }
    }
  })

  it('全市场汇总：按涨幅从高到低取前 top 段，同涨幅见顶早的在前、再按代码', () => {
    const segment = (gain: number, peak: number) => ({ gain, peak }) as BullSegment
    const ranked = rankBullSegments(
      [
        { symbol: 'B', segment: segment(50, 3) },
        { symbol: 'A', segment: segment(50, 3) },
        { symbol: 'C', segment: segment(80, 9) },
        { symbol: 'D', segment: segment(50, 1) },
      ],
      3,
    )
    expect(ranked.map((item) => item.symbol)).toEqual(['C', 'D', 'A'])
  })
})

describe('历史牛股：一段的题材', () => {
  it('段内涨停原因按「+」拆成题材，出现天数最多的那个；同数取先出现的；同一天重复的只算一次', () => {
    expect(bullTheme(['算力+CPO', null, 'CPO+液冷', 'CPO'])).toBe('CPO')
    expect(bullTheme(['机器人+减速器', '减速器+机器人'])).toBe('机器人')
    expect(bullTheme(['固态电池+固态电池+锂矿', '锂矿'])).toBe('锂矿')
  })

  it('一天都没有原因写 null（界面写「—」，不猜）', () => {
    expect(bullTheme([null, undefined, ''])).toBeNull()
    expect(bullTheme([])).toBeNull()
  })
})

/** 硬算：每个能当基准日的下标，往后数窗口（遇到缺档停下）找最高的复权收盘，取全部里最大的涨幅；没有正的是 null。 */
function bruteBest(series: BullSeries, days: number): number | null {
  const length = series.dates.length
  const level: number[] = []
  let value = 1
  for (let at = 0; at < length; at++) {
    const ok = series.stored[at] && series.close[at] > 0 && series.prev[at] > 0
    if (ok) value *= series.close[at] / series.prev[at]
    level.push(ok ? value : Number.NaN)
  }
  let best: number | null = null
  for (let base = 0; base < length - 1; base++) {
    if (Number.isNaN(level[base])) continue
    let high = -Infinity
    for (let at = base + 1; at <= Math.min(base + days, length - 1); at++) {
      if (!series.stored[at]) break
      if (!Number.isNaN(level[at])) high = Math.max(high, level[at])
    }
    if (high === -Infinity) continue
    const gain = (high / level[base] - 1) * 100
    if (gain > 0 && (best === null || gain > best)) best = gain
  }
  return best
}
