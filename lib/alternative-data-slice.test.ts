import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ALTERNATIVE_AS_OF,
  buildAlternativeDataSlice,
  fixtureAlternativeDataProvider,
  restoreAlternativeDataSnapshot,
  serializeAlternativeDataSnapshot,
} from './alternative-data-slice'
import type { EventObservation, SlicePlan } from '@/types/alternative-data'

const plan: SlicePlan = {
  instrumentRef: { venue: 'BINANCE', symbol: 'BTC-USDT', assetClass: 'crypto-perpetual' },
  timeframe: '1D',
  asOf: DEFAULT_ALTERNATIVE_AS_OF,
  categories: ['宏观', '科技', '加密'],
  directions: ['bullish', 'bearish', 'neutral'],
  horizons: ['T+1', 'T+3', 'T+5'],
  maxObservations: 32,
}

function observation(partial: Partial<EventObservation>): EventObservation {
  return {
    schemaVersion: 'alternative-data.event-observation.v1',
    id: 'custom-1',
    instrumentRef: plan.instrumentRef,
    eventTime: '2025-01-03T08:00:00.000Z',
    availableTime: '2025-01-03T08:01:00.000Z',
    effectiveTime: '2025-01-03T08:00:00.000Z',
    asOf: plan.asOf,
    timezone: 'UTC',
    category: '宏观',
    direction: 'bullish',
    impact: 0.7,
    source: { provider: 'test', dataset: 'events' },
    revision: 0,
    withdrawal: false,
    quality: { status: 'complete', flags: [] },
    ...partial,
  }
}

describe('alternative data slice', () => {
  it('is deterministic on fixed UTC asOf and aligns event bars to candle times', () => {
    const first = buildAlternativeDataSlice(plan)
    const second = buildAlternativeDataSlice(plan)
    expect(first).toEqual(second)
    expect(first.candles.at(-1)?.time).toBe(first.clock.endTime)
    expect(first.markers.every((marker) => marker.barTime % first.clock.stepSec === 0)).toBe(true)
    expect(first.markers.every((marker) => marker.eventTime <= plan.asOf)).toBe(true)
    expect(first.observations[0]).toMatchObject({ observedAt: '2025-01-03T08:06:00.000Z', sequence: 8, cursor: 'initial-news:n8', freshnessSec: 60 })
    expect(first.observations.every((item) => item.observedAt.endsWith('Z') && (item.freshnessSec ?? -1) >= 0)).toBe(true)
    expect(serializeAlternativeDataSnapshot(first)).toBe(serializeAlternativeDataSnapshot(second))
  })

  it('applies category, direction, source and inclusive time boundaries', () => {
    const custom = [
      observation({ id: 'in', category: '宏观' }),
      observation({ id: 'out-category', category: '科技' }),
      observation({ id: 'after', eventTime: '2025-01-03T08:00:01.000Z', asOf: '2025-01-03T07:00:00.000Z' }),
    ]
    const result = buildAlternativeDataSlice({ ...plan, categories: ['宏观'], directions: ['bullish'] }, () => custom)
    expect(result.observations.map((item) => item.id)).toEqual(['in'])
  })

  it('reports missing, late, duplicate, revised and withdrawal quality diagnostics', () => {
    const result = buildAlternativeDataSlice(plan, () => [
      observation({ id: 'a' }),
      observation({ id: 'a', revision: 1, availableTime: '2025-01-04T00:00:00.000Z' }),
      observation({ id: 'withdrawn', withdrawal: true }),
    ])
    expect(result.quality.status).toBe('partial')
    expect(result.quality.flags).toEqual(expect.arrayContaining(['late', 'duplicate', 'revised', 'missing']))
    expect(result.observations.find((item) => item.id === 'withdrawn')).toBeUndefined()
  })

  it('distinguishes stale history from an unavailable provider', () => {
    const stale = buildAlternativeDataSlice(plan, () => [observation({
      eventTime: '2024-01-03T08:00:00.000Z',
      availableTime: '2024-01-03T08:01:00.000Z',
      effectiveTime: '2024-01-03T08:00:00.000Z',
      asOf: plan.asOf,
    })])
    expect(stale.quality.status).toBe('stale')
    expect(buildAlternativeDataSlice(plan, () => []).quality.status).toBe('unavailable')
  })

  it('returns T+1/T+3/T+5 event horizons without using candleIndex as authority', () => {
    const result = buildAlternativeDataSlice(plan)
    expect(result.eventReturns[0]).toHaveProperty('eventTime')
    expect(result.eventReturns[0].horizons.map((item) => item.horizon)).toEqual(['T+1', 'T+3', 'T+5'])
    expect(result.eventReturns[0].horizons.every((item) => typeof item.returnPct === 'number' || item.status === 'unavailable')).toBe(true)
  })

  it('normalizes feed metadata and reports sequence gaps, duplicates and invalid freshness', () => {
    const result = buildAlternativeDataSlice(plan, () => [
      observation({ id: 'seq-1', sequence: 10, observedAt: '2025-01-03T08:00:05.000Z', freshnessSec: 5 }),
      observation({ id: 'seq-2', sequence: 12, observedAt: '2025-01-03T08:01:05.000Z', freshnessSec: 5 }),
      observation({ id: 'seq-3', sequence: 12, observedAt: '2025-01-03T08:02:05.000Z', freshnessSec: 5 }),
      observation({ id: 'bad-freshness', sequence: 13, observedAt: '2025-01-03T08:03:00.000Z', freshnessSec: -1 }),
      observation({ id: 'bad-sequence', sequence: -1, observedAt: '2025-01-03T08:04:00.000Z', freshnessSec: 5 }),
    ])
    expect(result.observations[0]).toMatchObject({ observedAt: '2025-01-03T08:00:05.000Z', sequence: 10, freshnessSec: 5 })
    expect(result.quality.flags).toEqual(expect.arrayContaining(['sequence-gap', 'duplicate', 'sequence-invalid', 'freshness-invalid']))
    expect(result.quality.sequenceGaps).toEqual(['seq-2'])
    expect(result.quality.sequenceDuplicates).toEqual(['seq-3'])
    expect(result.quality.sequenceInvalid).toEqual(['bad-sequence'])
    expect(result.quality.freshnessInvalid).toEqual(['bad-freshness'])
  })

  it('roundtrips a snapshot and rejects tampered hashes', () => {
    const slice = buildAlternativeDataSlice(plan)
    const encoded = serializeAlternativeDataSnapshot(slice)
    expect(restoreAlternativeDataSnapshot(encoded)).toEqual(slice)
    expect(() => restoreAlternativeDataSnapshot(encoded.replace('BTC-USDT', 'ETH-USDT'))).toThrow(/hash|snapshot/i)
  })

  it('keeps provider provenance, lineage and evidence deterministic and analysis-only', () => {
    const result = buildAlternativeDataSlice(plan, fixtureAlternativeDataProvider)
    expect(result.provenance.runId).toMatch(/^alternative-data-/)
    expect(result.provenance.resultHash).toBe(result.evidence.resultHash)
    expect(result.lineage.sourceObservationIds.length).toBeGreaterThan(0)
    expect(result.forecast).toBeUndefined()
    expect(buildAlternativeDataSlice(plan, () => []).provenance.sourceMode).toBe('OFFLINE PROVIDER')
  })
})
