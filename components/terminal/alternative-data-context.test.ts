import { describe, expect, it } from 'vitest'
import type { EventObservation } from '@/types/alternative-data'
import {
  createAlternativeDataPlan,
  filterAlternativeObservations,
  sliceRequestKey,
} from './alternative-data-context'

describe('alternative data terminal provider', () => {
  it('creates one deterministic request key and plan for a symbol/timeframe', () => {
    const plan = createAlternativeDataPlan('NASDAQ', 'AAPL', '5D')
    expect(sliceRequestKey(plan)).toBe('NASDAQ:AAPL:5D')
    expect(plan).toMatchObject({
      instrumentRef: { venue: 'NASDAQ', symbol: 'AAPL' },
      timeframe: '5D',
      horizons: ['T+1', 'T+3', 'T+5'],
      maxObservations: 100,
    })
    expect(plan.asOf.endsWith('Z')).toBe(true)
  })

  it('filters events by text, direction, and category without mutating the slice', () => {
    const observations = [
      { id: 'a', headline: 'Revenue growth', direction: 'bullish', category: 'earnings' },
      { id: 'b', headline: 'Rate risk', direction: 'bearish', category: 'macro' },
    ] as unknown as EventObservation[]
    expect(filterAlternativeObservations(observations, { query: 'growth' }).map((item) => item.id)).toEqual(['a'])
    expect(filterAlternativeObservations(observations, { direction: 'bearish' }).map((item) => item.id)).toEqual(['b'])
    expect(filterAlternativeObservations(observations, { category: 'earnings' }).map((item) => item.id)).toEqual(['a'])
    expect(observations.map((item) => item.id)).toEqual(['a', 'b'])
  })
})
