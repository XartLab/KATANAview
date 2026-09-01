import type { AlternativeDataProvider } from './alternative-data-slice'
import type { EventObservation, InstrumentRef, SlicePlan } from '@/types/alternative-data'

export type LiveLikeEnvelope = { sourceMode: 'LIVE-LIKE CONTRACT'; observedAt: string; sequence: number; freshnessSec: number; provenance: { provider: string; dataset: string } }

const instrument: InstrumentRef = { venue: 'NASDAQ', symbol: 'AAPL', assetClass: 'equity', currency: 'USD' }
const base = { schemaVersion: 'alternative-data.event-observation.v1' as const, instrumentRef: instrument, timezone: 'UTC' as const, category: 'earnings', direction: 'bullish' as const, impact: 0.7, source: { provider: 'contract-harness', dataset: 'fixed-news' }, headline: 'Contract event' }

export const LIVE_LIKE_SEQUENCE: readonly (EventObservation & { envelope: LiveLikeEnvelope })[] = [
  { ...base, id: 'evt-early', eventTime: '2025-01-03T10:00:00.000Z', availableTime: '2025-01-03T10:01:00.000Z', effectiveTime: '2025-01-03T10:01:00.000Z', asOf: '2025-01-03T12:00:00.000Z', revision: 1, withdrawal: false, quality: { status: 'complete', flags: [] }, envelope: { sourceMode: 'LIVE-LIKE CONTRACT', observedAt: '2025-01-03T10:01:05.000Z', sequence: 1, freshnessSec: 5, provenance: { provider: 'contract-harness', dataset: 'fixed-news' } } },
  { ...base, id: 'evt-late', eventTime: '2025-01-03T09:00:00.000Z', availableTime: '2025-01-04T00:00:00.000Z', effectiveTime: '2025-01-03T09:00:00.000Z', asOf: '2025-01-03T12:00:00.000Z', revision: 1, withdrawal: false, quality: { status: 'partial', flags: ['late'] }, envelope: { sourceMode: 'LIVE-LIKE CONTRACT', observedAt: '2025-01-04T00:00:01.000Z', sequence: 2, freshnessSec: 86401, provenance: { provider: 'contract-harness', dataset: 'fixed-news' } } },
  { ...base, id: 'evt-revision', eventTime: '2025-01-03T08:00:00.000Z', availableTime: '2025-01-03T08:05:00.000Z', effectiveTime: '2025-01-03T08:05:00.000Z', asOf: '2025-01-03T12:00:00.000Z', revision: 1, withdrawal: false, quality: { status: 'complete', flags: [] }, envelope: { sourceMode: 'LIVE-LIKE CONTRACT', observedAt: '2025-01-03T08:05:02.000Z', sequence: 3, freshnessSec: 2, provenance: { provider: 'contract-harness', dataset: 'fixed-news' } } },
  { ...base, id: 'evt-revision', eventTime: '2025-01-03T08:00:00.000Z', availableTime: '2025-01-03T08:05:00.000Z', effectiveTime: '2025-01-03T08:05:00.000Z', asOf: '2025-01-03T12:00:00.000Z', revision: 2, withdrawal: false, impact: 0.9, quality: { status: 'complete', flags: ['revised'] }, envelope: { sourceMode: 'LIVE-LIKE CONTRACT', observedAt: '2025-01-03T08:06:02.000Z', sequence: 4, freshnessSec: 362, provenance: { provider: 'contract-harness', dataset: 'fixed-news' } } },
  { ...base, id: 'evt-withdrawn', eventTime: '2025-01-03T07:00:00.000Z', availableTime: '2025-01-03T07:01:00.000Z', effectiveTime: '2025-01-03T07:01:00.000Z', asOf: '2025-01-03T12:00:00.000Z', revision: 1, withdrawal: true, quality: { status: 'partial', flags: ['withdrawn'] }, envelope: { sourceMode: 'LIVE-LIKE CONTRACT', observedAt: '2025-01-03T07:02:00.000Z', sequence: 5, freshnessSec: 120, provenance: { provider: 'contract-harness', dataset: 'fixed-news' } } },
]

export const liveLikeAlternativeDataProvider: AlternativeDataProvider = (plan: SlicePlan) => LIVE_LIKE_SEQUENCE.filter((item) => item.instrumentRef.symbol === plan.instrumentRef.symbol).map(({ envelope, ...observation }) => ({ ...observation, observedAt: envelope.observedAt, sequence: envelope.sequence, cursor: `${envelope.provenance.provider}:${envelope.provenance.dataset}:${envelope.sequence}`, freshnessSec: envelope.freshnessSec }))

export function validateLiveLikeSequence(): string[] {
  const errors: string[] = []
  let previous = 0
  for (const item of LIVE_LIKE_SEQUENCE) {
    if (item.envelope.sequence <= previous) errors.push(`sequence not increasing: ${item.id}`)
    previous = item.envelope.sequence
    if (Date.parse(item.envelope.observedAt) < Date.parse(item.availableTime)) errors.push(`observedAt precedes availableTime: ${item.id}`)
  }
  return errors
}
