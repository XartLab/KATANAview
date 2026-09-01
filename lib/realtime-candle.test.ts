import { describe, expect, it } from 'vitest'
import { getIndicatorDefinition } from './indicators/catalog'
import {
  aggregateRealtimeQuote,
  createRealtimeCandleState,
} from './realtime-candle'
import type { Candle } from './market-data'

const seed: Candle[] = [
  { time: 300, open: 10, high: 10, low: 10, close: 10, volume: 100 },
  { time: 600, open: 11, high: 11, low: 11, close: 11, volume: 42 },
]

describe('realtime candle aggregation', () => {
  it('updates OHLC and derives current-bar volume from cumulative quote volume', () => {
    const first = aggregateRealtimeQuote(seed, '1D', { time: 601, price: 11, volume: 1_000 })
    expect(first.candles.at(-1)).toEqual({
      time: 600,
      open: 11,
      high: 11,
      low: 11,
      close: 11,
      volume: 0,
    })
    expect(first.volumeProvenance).toBe('real')

    const second = aggregateRealtimeQuote(
      first.candles,
      '1D',
      { time: 602, price: 12, volume: 1_015 },
      first.state,
    )
    expect(second.candles.at(-1)).toEqual({
      time: 600,
      open: 11,
      high: 12,
      low: 11,
      close: 12,
      volume: 15,
    })
    expect(second.volumeProvenance).toBe('real')
  })

  it('lets IndicatorCatalog recompute from the updated OHLCV bar', () => {
    const first = aggregateRealtimeQuote(seed, '1D', { time: 601, price: 11, volume: 1_000 })
    const before = getIndicatorDefinition('vwap')!.compute!(
      first.candles.map((bar) => ({ ...bar })),
      { period: 2 },
    )[0].values.at(-1)
    const second = aggregateRealtimeQuote(
      first.candles,
      '1D',
      { time: 602, price: 12, volume: 1_015 },
      first.state,
    )
    const after = getIndicatorDefinition('vwap')!.compute!(
      second.candles.map((bar) => ({ ...bar })),
      { period: 2 },
    )[0].values.at(-1)

    expect(before).toBe(10)
    expect(after).toBeCloseTo((10 * 100 + ((11 + 12 + 12) / 3) * 15) / 115, 8)
  })

  it('does not infer volume when the quote has no volume', () => {
    const sameBar = aggregateRealtimeQuote(seed, '1D', { time: 601, price: 12 })
    expect(sameBar.candles.at(-1)?.volume).toBe(42)
    expect(sameBar.volumeProvenance).toBe('unknown')

    const nextBar = aggregateRealtimeQuote(seed, '1D', { time: 900, price: 13 })
    expect(nextBar.candles.at(-1)).toEqual({
      time: 900,
      open: 13,
      high: 13,
      low: 13,
      close: 13,
      volume: 0,
    })
    expect(nextBar.volumeProvenance).toBe('unknown')
  })

  it('ignores out-of-order observations', () => {
    const first = aggregateRealtimeQuote(seed, '1D', { time: 602, price: 12, volume: 1_015 })
    const stale = aggregateRealtimeQuote(
      first.candles,
      '1D',
      { time: 601, price: 9, volume: 1_001 },
      first.state,
    )
    expect(stale.candles).toEqual(first.candles)
    expect(stale.state).toEqual(first.state)
    expect(stale.volumeProvenance).toBe('unchanged')
  })

  it('returns unchanged for an invalid quote without fabricating a bar', () => {
    const result = aggregateRealtimeQuote(seed, '1D', { time: 601, price: Number.NaN, volume: 1_000 }, createRealtimeCandleState())
    expect(result.candles).toEqual(seed)
    expect(result.volumeProvenance).toBe('unchanged')
  })
})
