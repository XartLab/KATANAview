// depth-profile.ts 覆盖：累计曲线正确性、排序、空输入、maxLevels 截断、非法档过滤、插值。
import { describe, expect, it } from 'vitest'
import { buildDepthProfile, cumulativeAtDepth, type DepthProfile, type DepthLevel } from './depth-profile'

const BIDS: DepthLevel[] = [
  [100, 10],
  [99, 5],
  [98, 20],
]
const ASKS: DepthLevel[] = [
  [101, 8],
  [102, 12],
  [103, 4],
]
describe('buildDepthProfile — cumulative curves', () => {
  it('builds the bid curve ascending by price, cumulative growing toward the best bid', () => {
    const p = buildDepthProfile(BIDS, ASKS)
    expect(p.bids.map((pt) => pt.price)).toEqual([98, 99, 100])
    expect(p.bids.map((pt) => pt.cumulative)).toEqual([20, 25, 35])
    expect(p.bids.map((pt) => pt.size)).toEqual([20, 5, 10])
    expect(p.bids.map((pt) => pt.isBest)).toEqual([false, false, true])
  })

  it('builds the ask curve descending by price, cumulative growing toward the best ask', () => {
    const p = buildDepthProfile(BIDS, ASKS)
    expect(p.asks.map((pt) => pt.price)).toEqual([103, 102, 101])
    expect(p.asks.map((pt) => pt.cumulative)).toEqual([4, 16, 24])
    expect(p.asks.map((pt) => pt.isBest)).toEqual([false, false, true])
  })

  it('derives bestBid/bestAsk/mid/spread/totals/maxCumulative', () => {
    const p = buildDepthProfile(BIDS, ASKS)
    expect(p.bestBid).toBe(100)
    expect(p.bestAsk).toBe(101)
    expect(p.mid).toBeCloseTo(100.5, 6)
    expect(p.spread).toBeCloseTo(1, 6)
    expect(p.totalBid).toBe(35)
    expect(p.totalAsk).toBe(24)
    expect(p.maxCumulative).toBe(35)
    expect(p.maxLevels).toBe(20)
  })

  it('sorts unsorted/out-of-order input (best-first after sort, defensive)', () => {
    const p = buildDepthProfile(
      [
        [99, 5],
        [100, 10],
        [98, 20],
      ],
      [
        [103, 4],
        [101, 8],
        [102, 12],
      ],
    )
    expect(p.bestBid).toBe(100)
    expect(p.bestAsk).toBe(101)
    expect(p.bids.map((pt) => pt.cumulative)).toEqual([20, 25, 35])
    expect(p.asks.map((pt) => pt.cumulative)).toEqual([4, 16, 24])
  })

  it('merges duplicate prices by summing sizes before cumulating', () => {
    const p = buildDepthProfile(
      [
        [100, 10],
        [100, 5],
        [99, 3],
      ],
      [],
    )
    expect(p.bids).toHaveLength(2)
    expect(p.bids[1]).toMatchObject({ price: 100, size: 15, cumulative: 18, isBest: true })
  })

  it('filters invalid levels (non-finite / non-positive price / negative size)', () => {
    const p = buildDepthProfile(
      [
        [100, 10],
        [NaN, 5],
        [Infinity, 5],
        [0, 5],
        [-1, 5],
        [99, -2],
        [99, 3],
      ],
      [],
    )
    expect(p.bids).toHaveLength(2)
    expect(p.totalBid).toBe(13)
    expect(p.bestBid).toBe(100)
  })
})

describe('buildDepthProfile — empty input', () => {
  it('both sides empty → empty arrays, null bests, zero totals, no throw', () => {
    const p = buildDepthProfile([], [])
    expect(p.bids).toHaveLength(0)
    expect(p.asks).toHaveLength(0)
    expect(p.bestBid).toBeNull()
    expect(p.bestAsk).toBeNull()
    expect(p.mid).toBeNull()
    expect(p.spread).toBeNull()
    expect(p.totalBid).toBe(0)
    expect(p.totalAsk).toBe(0)
    expect(p.maxCumulative).toBe(0)
  })

  it('only bids present → mid falls back to best bid, spread null', () => {
    const p = buildDepthProfile(BIDS, [])
    expect(p.bids.length).toBeGreaterThan(0)
    expect(p.asks).toHaveLength(0)
    expect(p.bestAsk).toBeNull()
    expect(p.mid).toBe(100)
    expect(p.spread).toBeNull()
  })

  it('only asks present → mid falls back to best ask, spread null', () => {
    const p = buildDepthProfile([], ASKS)
    expect(p.bids).toHaveLength(0)
    expect(p.asks.length).toBeGreaterThan(0)
    expect(p.bestBid).toBeNull()
    expect(p.mid).toBe(101)
    expect(p.spread).toBeNull()
  })
})

describe('buildDepthProfile — maxLevels truncation', () => {
  it('keeps the innermost (best) levels and truncates totals to the kept set', () => {
    const p = buildDepthProfile(BIDS, ASKS, 2)
    expect(p.bids.map((pt) => pt.price)).toEqual([99, 100])
    expect(p.bids.map((pt) => pt.cumulative)).toEqual([5, 15])
    expect(p.totalBid).toBe(15)
    expect(p.asks.map((pt) => pt.price)).toEqual([102, 101])
    expect(p.asks.map((pt) => pt.cumulative)).toEqual([12, 20])
    expect(p.totalAsk).toBe(20)
    expect(p.maxCumulative).toBe(20)
    expect(p.maxLevels).toBe(2)
    // best 价不受截断影响
    expect(p.bestBid).toBe(100)
    expect(p.bestAsk).toBe(101)
  })

  it('maxLevels=1 keeps only the best level per side', () => {
    const p = buildDepthProfile(BIDS, ASKS, 1)
    expect(p.bids).toHaveLength(1)
    expect(p.bids[0]).toMatchObject({ price: 100, size: 10, cumulative: 10, isBest: true })
    expect(p.asks).toHaveLength(1)
    expect(p.asks[0]).toMatchObject({ price: 101, size: 8, cumulative: 8, isBest: true })
    expect(p.maxCumulative).toBe(10)
  })

  it('maxLevels smaller than level count never exceeds it; non-positive clamps to 1', () => {
    expect(buildDepthProfile(BIDS, ASKS, 0).maxLevels).toBe(1)
    expect(buildDepthProfile(BIDS, ASKS, -3).maxLevels).toBe(1)
    expect(buildDepthProfile(BIDS, ASKS, 2.9).bids).toHaveLength(2)
  })

  it('does not invent levels when the side has fewer than maxLevels', () => {
    const p = buildDepthProfile(BIDS, ASKS, 100)
    expect(p.bids).toHaveLength(3)
    expect(p.asks).toHaveLength(3)
    expect(p.totalBid).toBe(35)
  })
})

describe('cumulativeAtDepth — crosshair readout', () => {
  const p: DepthProfile = buildDepthProfile(BIDS, ASKS)

  it('interpolates bid cumulative between adjacent price levels', () => {
    expect(cumulativeAtDepth(p, 98.5).bid).toBeCloseTo(22.5, 6)
    expect(cumulativeAtDepth(p, 99.5).bid).toBeCloseTo(30, 6)
  })

  it('clamps bid cumulative outside the bid range', () => {
    expect(cumulativeAtDepth(p, 97).bid).toBeCloseTo(20, 6) // below lowest bid → first cum
    expect(cumulativeAtDepth(p, 101).bid).toBeCloseTo(35, 6) // at/above best bid → totalBid
  })

  it('interpolates ask cumulative between adjacent price levels', () => {
    expect(cumulativeAtDepth(p, 102.5).ask).toBeCloseTo(10, 6)
    expect(cumulativeAtDepth(p, 101.5).ask).toBeCloseTo(20, 6)
  })

  it('clamps ask cumulative outside the ask range', () => {
    expect(cumulativeAtDepth(p, 104).ask).toBeCloseTo(4, 6) // above highest ask → first cum
    expect(cumulativeAtDepth(p, 100).ask).toBeCloseTo(24, 6) // at/below best ask → totalAsk
  })

  it('empty profile → zero readout, no throw', () => {
    const empty = buildDepthProfile([], [])
    expect(cumulativeAtDepth(empty, 100)).toEqual({ bid: 0, ask: 0 })
  })
})
