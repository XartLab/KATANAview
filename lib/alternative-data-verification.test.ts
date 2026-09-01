import { describe, expect, it } from 'vitest'
import { buildAlternativeDataSlice, DEFAULT_ALTERNATIVE_AS_OF, serializeAlternativeDataSnapshot, restoreAlternativeDataSnapshot } from './alternative-data-slice'
import { liveLikeAlternativeDataProvider, validateLiveLikeSequence } from './alternative-data-verification'
import type { SlicePlan } from '@/types/alternative-data'

const plan: SlicePlan = { instrumentRef: { venue: 'NASDAQ', symbol: 'AAPL' }, timeframe: '1D', asOf: DEFAULT_ALTERNATIVE_AS_OF, horizons: ['T+1', 'T+3', 'T+5'], maxObservations: 50 }

describe('alternative data live-like contract', () => {
  it('tracks ordering, delayed availability, revisions and withdrawals without calling fixture live', () => {
    expect(validateLiveLikeSequence()).toEqual([])
    const slice = buildAlternativeDataSlice(plan, liveLikeAlternativeDataProvider)
    expect(slice.provenance.sourceMode).toBe('OFFLINE PROVIDER')
    expect(slice.provenance.provider).toBe('offline provider')
    expect(slice.quality.flags).toEqual(expect.arrayContaining(['duplicate', 'late', 'revised', 'withdrawn']))
    expect(slice.observations.map((item) => item.id)).toEqual(['evt-revision', 'evt-early'])
    expect(slice.observations[0]).toMatchObject({ observedAt: '2025-01-03T08:06:02.000Z', sequence: 4, cursor: 'contract-harness:fixed-news:4', freshnessSec: 362 })
    expect(slice.eventReturns[0].horizons).toHaveLength(3)
    expect(slice.clock.asOf).toBe(plan.asOf)
  })
  it('rejects snapshot tampering and restores an intact snapshot', () => {
    const slice = buildAlternativeDataSlice(plan, liveLikeAlternativeDataProvider)
    const encoded = serializeAlternativeDataSnapshot(slice)
    const restored = restoreAlternativeDataSnapshot(encoded)
    expect(restored.provenance.resultHash).toBe(slice.provenance.resultHash)
    expect(restored.observations[0]).toMatchObject({ observedAt: '2025-01-03T08:06:02.000Z', sequence: 4, freshnessSec: 362 })
    const tampered = encoded.replace('evt-early', 'evt-hacked')
    expect(() => restoreAlternativeDataSnapshot(tampered)).toThrow('snapshot hash mismatch')
  })
})
