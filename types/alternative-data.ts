import type { Candle, Timeframe } from '@/lib/market-data'

export const ALTERNATIVE_DATA_SCHEMA_VERSION = 'alternative-data.slice.v1' as const
export const EVENT_OBSERVATION_SCHEMA_VERSION = 'alternative-data.event-observation.v1' as const
export const ALTERNATIVE_DATA_HORIZONS = ['T+1', 'T+3', 'T+5'] as const
export type AlternativeDataHorizon = (typeof ALTERNATIVE_DATA_HORIZONS)[number]
export type AlternativeDataQualityStatus = 'complete' | 'partial' | 'stale' | 'unavailable'
export type AlternativeDataQualityFlag = 'missing' | 'late' | 'duplicate' | 'revised' | 'withdrawn' | 'sequence-gap' | 'sequence-invalid' | 'freshness-invalid'
export type EventDirection = 'bullish' | 'bearish' | 'neutral'

export type InstrumentRef = {
  venue: string
  symbol: string
  assetClass?: string
  currency?: string
}
export type ObservationSource = { provider: string; dataset: string; uri?: string }
export type ObservationQuality = { status: AlternativeDataQualityStatus; flags: readonly AlternativeDataQualityFlag[]; note?: string }

export type EventObservation = {
  schemaVersion: typeof EVENT_OBSERVATION_SCHEMA_VERSION
  id: string
  instrumentRef: InstrumentRef
  eventTime: string
  availableTime: string
  effectiveTime: string
  asOf: string
  timezone: 'UTC'
  /** Ingest observation clock, normalized to UTC in a slice. */
  observedAt?: string
  /** Provider cursor and sequence are optional on legacy inputs and defaulted by normalization. */
  sequence?: number
  cursor?: string
  /** Non-negative observedAt - eventTime latency, in seconds. */
  freshnessSec?: number
  category: string
  direction: EventDirection
  impact: number
  source: ObservationSource
  revision: number
  withdrawal: boolean
  quality: ObservationQuality
  headline?: string
}

export type SlicePlan = {
  instrumentRef: InstrumentRef
  timeframe: Timeframe
  asOf: string
  categories?: readonly string[]
  directions?: readonly EventDirection[]
  providers?: readonly string[]
  horizons: readonly AlternativeDataHorizon[]
  maxObservations: number
}
export type SliceClock = { asOf: string; startTime: number; endTime: number; stepSec: number; candleCount: number }
export type EventMarker = { eventId: string; eventTime: string; barTime: number; candleIndex: number }
export type EmotionAggregate = { observationCount: number; bullish: number; bearish: number; neutral: number; score: number; byCategory: Readonly<Record<string, number>> }
export type HorizonReturn = { horizon: AlternativeDataHorizon; status: 'available' | 'unavailable'; returnPct: number | null; targetBarTime: number | null }
export type EventReturnStats = { eventId: string; eventTime: string; barTime: number; preEventReturnPct: number | null; horizons: readonly HorizonReturn[] }
export type AlternativeDataQuality = {
  status: AlternativeDataQualityStatus
  flags: readonly AlternativeDataQualityFlag[]
  missing: readonly string[]
  late: readonly string[]
  duplicate: readonly string[]
  revised: readonly string[]
  withdrawn: readonly string[]
  sequenceGaps: readonly string[]
  sequenceDuplicates: readonly string[]
  sequenceInvalid: readonly string[]
  freshnessInvalid: readonly string[]
}
export type AlternativeDataSourceMode = 'FIXTURE PLAYBACK' | 'OFFLINE PROVIDER' | 'LIVE' | 'UNAVAILABLE'
export type AlternativeDataNewsProvenance = { sourceMode: 'FIXTURE PLAYBACK' | 'OFFLINE PROVIDER' | 'UNAVAILABLE'; provider: string; dataset: string; observedAt: string; sequence: readonly number[]; cursor: string; freshnessSec: number; asOf: string; error?: { message: string } }
export type AlternativeDataProvenance = { sourceMode: AlternativeDataSourceMode; provider: string; runId: string; dataVersion: string; asOf: string; resultHash: string; observedAt?: string; sequence?: number; cursor?: string; freshnessSec?: number; error?: { code: string; message: string }; news?: AlternativeDataNewsProvenance }
export type AlternativeDataLineage = { sourceObservationIds: readonly string[]; transformations: readonly string[] }
export type AlternativeDataEvidence = { runId: string; dataVersion: string; resultHash: string; verified: false; verificationNote: string }
export type NormalizedEventObservation = EventObservation & {
  observedAt: string
  sequence: number
  cursor: string
  freshnessSec: number
}
export type AlternativeDataSlice = {
  schemaVersion: typeof ALTERNATIVE_DATA_SCHEMA_VERSION
  plan: SlicePlan
  clock: SliceClock
  candles: readonly Candle[]
  observations: readonly NormalizedEventObservation[]
  emotion: EmotionAggregate
  markers: readonly EventMarker[]
  eventReturns: readonly EventReturnStats[]
  quality: AlternativeDataQuality
  provenance: AlternativeDataProvenance
  lineage: AlternativeDataLineage
  evidence: AlternativeDataEvidence
  forecast?: never
}
export type AlternativeDataSnapshot = { snapshotVersion: 'alternative-data.snapshot.v1'; snapshotId: string; slice: AlternativeDataSlice }
