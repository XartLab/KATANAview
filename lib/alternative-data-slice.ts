import { generateCandles, hashSeed, INITIAL_NEWS, type Candle, type Timeframe } from './market-data'
import type {
  AlternativeDataHorizon,
  AlternativeDataQuality,
  AlternativeDataQualityFlag,
  AlternativeDataSlice,
  AlternativeDataSnapshot,
  EventDirection,
  EventMarker,
  EventObservation,
  EventReturnStats,
  HorizonReturn,
  InstrumentRef,
  NormalizedEventObservation,
  SlicePlan,
} from '@/types/alternative-data'
import { ALTERNATIVE_DATA_HORIZONS, ALTERNATIVE_DATA_SCHEMA_VERSION, EVENT_OBSERVATION_SCHEMA_VERSION } from '@/types/alternative-data'

export const DEFAULT_ALTERNATIVE_AS_OF = '2025-01-03T12:00:00.000Z'
export const MAX_SLICE_OBSERVATIONS = 500
export const MAX_SNAPSHOT_BYTES = 1_000_000
export const MAX_SNAPSHOTS = 32
const STEP_SEC: Record<Timeframe, number> = { '1D': 300, '5D': 1800, '1M': 86400, '1Y': 86400 }
const TIMEFRAMES: readonly Timeframe[] = ['1D', '5D', '1M', '1Y']

export type AlternativeDataMarketData = {
  status: 'LIVE' | 'STALE' | 'UNAVAILABLE'
  candles: readonly Candle[]
  provider: string
  dataset: string
  observedAt: string
  sequence: number
  cursor: string
  freshnessSec: number
  asOf: string
  error?: { code: string; message: string }
}
export type AlternativeDataNewsData = {
  status: 'PASS' | 'UNAVAILABLE'
  sourceMode: 'FIXTURE PLAYBACK' | 'OFFLINE PROVIDER' | 'UNAVAILABLE'
  provider: string
  dataset: string
  observedAt: string
  sequence: readonly number[]
  cursor: string
  freshnessSec: number
  asOf: string
  error?: { message: string }
}
export type AlternativeDataProvider = (plan: SlicePlan) => readonly EventObservation[]

function assertObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`)
  return value as Record<string, unknown>
}
function text(value: unknown, label: string, max = 120): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label} is invalid`)
  return value.trim()
}
function utc(value: unknown, label: string): string {
  const raw = text(value, label, 40)
  if (!/Z$/i.test(raw)) throw new Error(`${label} must be UTC`)
  const time = Date.parse(raw)
  if (!Number.isFinite(time)) throw new Error(`${label} is invalid`)
  return new Date(time).toISOString()
}
function instrument(value: unknown): InstrumentRef {
  const obj = assertObject(value, 'instrumentRef')
  return {
    venue: text(obj.venue, 'instrumentRef.venue', 40),
    symbol: text(obj.symbol, 'instrumentRef.symbol', 80),
    ...(obj.assetClass === undefined ? {} : { assetClass: text(obj.assetClass, 'instrumentRef.assetClass', 60) }),
    ...(obj.currency === undefined ? {} : { currency: text(obj.currency, 'instrumentRef.currency', 20) }),
  }
}

export function parseSlicePlan(value: unknown): SlicePlan {
  const obj = assertObject(value, 'plan')
  const timeframe = obj.timeframe
  if (!TIMEFRAMES.includes(timeframe as Timeframe)) throw new Error('timeframe is invalid')
  const maxObservations = obj.maxObservations === undefined ? 100 : obj.maxObservations
  if (typeof maxObservations !== 'number' || !Number.isInteger(maxObservations) || maxObservations < 1) throw new Error('maxObservations is invalid')
  if (maxObservations > MAX_SLICE_OBSERVATIONS) throw new RangeError('maxObservations exceeds limit')
  const horizons = obj.horizons === undefined ? ALTERNATIVE_DATA_HORIZONS : obj.horizons
  if (!Array.isArray(horizons) || horizons.length < 1 || horizons.length > 3 || horizons.some((item) => !ALTERNATIVE_DATA_HORIZONS.includes(item as AlternativeDataHorizon))) throw new Error('horizons are invalid')
  const list = (field: string, max: number): string[] | undefined => {
    if (obj[field] === undefined) return undefined
    if (!Array.isArray(obj[field]) || obj[field].length > max || obj[field].some((item) => typeof item !== 'string' || !item.trim())) throw new Error(`${field} is invalid`)
    return [...new Set((obj[field] as string[]).map((item) => item.trim()))]
  }
  const directions = list('directions', 3)
  if (directions?.some((item) => !['bullish', 'bearish', 'neutral'].includes(item))) throw new Error('directions are invalid')
  return {
    instrumentRef: instrument(obj.instrumentRef),
    timeframe: timeframe as Timeframe,
    asOf: utc(obj.asOf ?? DEFAULT_ALTERNATIVE_AS_OF, 'asOf'),
    categories: list('categories', 30),
    directions: directions as EventDirection[] | undefined,
    providers: list('providers', 20),
    horizons: [...new Set(horizons as AlternativeDataHorizon[])],
    maxObservations,
  }
}

function classify(headline: string): { direction: EventDirection; impact: number } {
  const bullish = /利好|上涨|突破|增长|积极|降息|获批|回购|超预期|供不应求|bull|rise|growth/i.test(headline)
  const bearish = /利空|下跌|暴跌|风险|制裁|加息|亏损|调查|跌破|干预|bear|fall|risk/i.test(headline)
  if (bullish && !bearish) return { direction: 'bullish', impact: 0.72 }
  if (bearish && !bullish) return { direction: 'bearish', impact: -0.72 }
  return { direction: 'neutral', impact: 0 }
}

export const fixtureAlternativeDataProvider: AlternativeDataProvider = (plan) => INITIAL_NEWS.map((item, index) => {
  const eventTime = item.eventTime ?? `${plan.asOf.slice(0, 10)}T${item.time}:00.000Z`
  const observedAt = new Date(Date.parse(eventTime) + 60_000).toISOString()
  const classified = classify(item.headline)
  return {
    schemaVersion: EVENT_OBSERVATION_SCHEMA_VERSION,
    id: item.id,
    instrumentRef: { ...plan.instrumentRef },
    eventTime,
    availableTime: observedAt,
    effectiveTime: eventTime,
    asOf: plan.asOf,
    timezone: 'UTC',
    observedAt,
    sequence: index + 1,
    cursor: `initial-news:${item.id}`,
    freshnessSec: 60,
    category: item.tag,
    direction: classified.direction,
    impact: classified.impact,
    source: { provider: 'INITIAL_NEWS fixture provider', dataset: 'initial-news' },
    revision: 0,
    withdrawal: false,
    quality: { status: 'complete', flags: [] },
    headline: item.headline,
  }
})

function stable(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj).filter((key) => obj[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stable(obj[key])}`).join(',')}}`
}
function digest(value: unknown): string {
  let hash = 2166136261
  for (const char of stable(value)) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}
function hashBasis(slice: AlternativeDataSlice): unknown {
  return {
    ...slice,
    provenance: { ...slice.provenance, resultHash: '' },
    evidence: { ...slice.evidence, resultHash: '' },
  }
}
export function computeAlternativeDataResultHash(slice: AlternativeDataSlice): string { return digest(hashBasis(slice)) }

function flagsFor(observation: EventObservation): AlternativeDataQualityFlag[] {
  return [...observation.quality.flags]
}
function addFlag(target: Set<AlternativeDataQualityFlag>, flag: AlternativeDataQualityFlag): void { target.add(flag) }
function numberInRange(value: number, min: number, max: number): boolean { return Number.isFinite(value) && value >= min && value <= max }

function buildQuality(flags: Set<AlternativeDataQualityFlag>, missing: string[], late: string[], duplicate: string[], revised: string[], withdrawn: string[], sequenceGaps: string[], sequenceDuplicates: string[], sequenceInvalid: string[], freshnessInvalid: string[], usable: number, candidates: number, staleOnly: boolean): AlternativeDataQuality {
  if (missing.length > 0 || (usable === 0 && candidates === 0)) addFlag(flags, 'missing')
  const status = usable === 0 && staleOnly ? 'stale' : usable === 0 && candidates === 0 ? 'unavailable' : usable === 0 && flags.size ? 'partial' : usable === 0 ? 'unavailable' : flags.size ? 'partial' : usable < candidates ? 'partial' : 'complete'
  return { status, flags: [...flags].sort(), missing: [...missing].sort(), late: [...late].sort(), duplicate: [...duplicate].sort(), revised: [...revised].sort(), withdrawn: [...withdrawn].sort(), sequenceGaps: [...sequenceGaps].sort(), sequenceDuplicates: [...sequenceDuplicates].sort(), sequenceInvalid: [...sequenceInvalid].sort(), freshnessInvalid: [...freshnessInvalid].sort() }
}

function pct(from: number, to: number): number { return Number((((to - from) / from) * 100).toFixed(4)) }
function returnsFor(markers: readonly EventMarker[], candles: readonly Candle[], horizons: readonly AlternativeDataHorizon[]): EventReturnStats[] {
  const steps = horizons.map((horizon) => Number(horizon.slice(2)))
  return markers.map((marker) => {
    const index = marker.candleIndex
    const preEventReturnPct = index > 0 ? pct(candles[index - 1].close, candles[index].close) : null
    const output: HorizonReturn[] = steps.map((step, position) => {
      const target = index + step
      return target < candles.length
        ? { horizon: horizons[position], status: 'available', returnPct: pct(candles[index].close, candles[target].close), targetBarTime: candles[target].time }
        : { horizon: horizons[position], status: 'unavailable', returnPct: null, targetBarTime: null }
    })
    return { eventId: marker.eventId, eventTime: marker.eventTime, barTime: marker.barTime, preEventReturnPct, horizons: output }
  })
}

export function buildAlternativeDataSlice(input: SlicePlan, provider: AlternativeDataProvider = fixtureAlternativeDataProvider, options: { marketData?: AlternativeDataMarketData; newsData?: AlternativeDataNewsData } = {}): AlternativeDataSlice {
  const plan = parseSlicePlan(input)
  const stepSec = STEP_SEC[plan.timeframe]
  const endTime = Math.floor(Date.parse(plan.asOf) / 1000 / stepSec) * stepSec
  const marketData = options.marketData
  const newsData = options.newsData
  const candles = marketData ? [...marketData.candles] : (() => {
    const candleEndPrice = 80 + (hashSeed(`${plan.instrumentRef.venue}:${plan.instrumentRef.symbol}`) % 12000) / 100
    return generateCandles(plan.instrumentRef.symbol, plan.timeframe, candleEndPrice, { endTimeSec: endTime })
  })()
  const startTime = candles.length > 0 ? candles[0].time : endTime
  const raw = provider(plan).slice(0, MAX_SLICE_OBSERVATIONS)
  const flags = new Set<AlternativeDataQualityFlag>()
  const missing: string[] = []
  const late: string[] = []
  const duplicate: string[] = []
  const revised: string[] = []
  const withdrawn: string[] = []
  const sequenceGaps: string[] = []
  const sequenceDuplicates: string[] = []
  const sequenceInvalid: string[] = []
  const freshnessInvalid: string[] = []
  const grouped = new Map<string, NormalizedEventObservation[]>()
  const sequenceSeen = new Set<number>()
  let previousSequence: number | undefined
  const normalizedRaw: NormalizedEventObservation[] = []
  for (let index = 0; index < raw.length; index++) {
    const observation = raw[index]
    if (observation.schemaVersion !== EVENT_OBSERVATION_SCHEMA_VERSION || observation.timezone !== 'UTC' || !observation.id) { missing.push(observation.id || 'unknown'); continue }
    if (observation.instrumentRef.venue !== plan.instrumentRef.venue || observation.instrumentRef.symbol !== plan.instrumentRef.symbol) { missing.push(observation.id); continue }
    if (!numberInRange(observation.impact, -1, 1)) { missing.push(observation.id); continue }
    const observedAtRaw = observation.observedAt ?? observation.availableTime
    const observedAtMs = Date.parse(observedAtRaw)
    const eventMs = Date.parse(observation.eventTime)
    if (!/Z$/i.test(observedAtRaw) || !Number.isFinite(observedAtMs) || !Number.isFinite(eventMs)) { missing.push(observation.id); continue }
    const sequence = observation.sequence ?? index + 1
    if (!Number.isInteger(sequence) || sequence < 0) { sequenceInvalid.push(observation.id); addFlag(flags, 'sequence-invalid'); continue }
    if (sequenceSeen.has(sequence)) { sequenceDuplicates.push(observation.id); addFlag(flags, 'duplicate') }
    if (previousSequence !== undefined && sequence > previousSequence + 1) { sequenceGaps.push(observation.id); addFlag(flags, 'sequence-gap') }
    if (previousSequence !== undefined && sequence < previousSequence) { sequenceInvalid.push(observation.id); addFlag(flags, 'sequence-invalid') }
    sequenceSeen.add(sequence)
    previousSequence = sequence
    const freshnessSec = observation.freshnessSec ?? (observedAtMs - eventMs) / 1000
    if (!Number.isFinite(freshnessSec) || freshnessSec < 0) { freshnessInvalid.push(observation.id); addFlag(flags, 'freshness-invalid'); continue }
    normalizedRaw.push({ ...observation, observedAt: new Date(observedAtMs).toISOString(), sequence, cursor: observation.cursor ?? `${observation.source.provider}:${observation.id}:${sequence}`, freshnessSec })
  }
  for (const observation of normalizedRaw) {
    const list = grouped.get(observation.id) ?? []
    list.push(observation)
    grouped.set(observation.id, list)
  }
  const observations: NormalizedEventObservation[] = []
  for (const [id, entries] of grouped) {
    const sorted = [...entries].sort((a, b) => b.revision - a.revision)
    const selected = sorted[0]
    if (entries.length > 1) { duplicate.push(id); addFlag(flags, 'duplicate') }
    if (entries.some((entry) => entry.revision !== selected.revision)) { revised.push(id); addFlag(flags, 'revised') }
    for (const entry of entries) for (const flag of flagsFor(entry)) addFlag(flags, flag)
    if (selected.withdrawal) { withdrawn.push(id); addFlag(flags, 'withdrawn'); continue }
    const eventMs = Date.parse(selected.eventTime)
    const availableMs = Date.parse(selected.availableTime)
    const effectiveMs = Date.parse(selected.effectiveTime)
    const sourceAsOfMs = Date.parse(selected.asOf)
    if (!Number.isFinite(eventMs) || !Number.isFinite(availableMs) || !Number.isFinite(effectiveMs) || !Number.isFinite(sourceAsOfMs) || eventMs > sourceAsOfMs) { missing.push(id); continue }
    if (availableMs > Date.parse(plan.asOf) || effectiveMs > Date.parse(plan.asOf)) { late.push(id); missing.push(id); addFlag(flags, 'late'); continue }
    if (eventMs > Date.parse(plan.asOf)) { missing.push(id); continue }
    if (eventMs < startTime * 1000 || eventMs > endTime * 1000) { missing.push(id); continue }
    if (plan.categories && !plan.categories.includes(selected.category)) continue
    if (plan.directions && !plan.directions.includes(selected.direction)) continue
    if (plan.providers && !plan.providers.includes(selected.source.provider)) continue
    observations.push(selected)
  }
  observations.sort((a, b) => a.eventTime.localeCompare(b.eventTime) || a.id.localeCompare(b.id))
  const limited = observations.slice(0, plan.maxObservations)
  const markers: EventMarker[] = limited.map((observation) => {
    const eventSec = Math.floor(Date.parse(observation.eventTime) / 1000)
    const barTime = Math.floor(eventSec / stepSec) * stepSec
    return { eventId: observation.id, eventTime: observation.eventTime, barTime, candleIndex: Math.max(0, Math.min(candles.length - 1, Math.round((barTime - startTime) / stepSec))) }
  })
  const byCategory: Record<string, number> = {}
  let score = 0, bullish = 0, bearish = 0, neutral = 0
  for (const item of limited) {
    score += item.impact
    byCategory[item.category] = (byCategory[item.category] ?? 0) + item.impact
    if (item.direction === 'bullish') bullish++
    else if (item.direction === 'bearish') bearish++
    else neutral++
  }
  const staleOnly = raw.length > 0 && limited.length === 0 && raw.every((item) => Date.parse(item.eventTime) < startTime * 1000)
  let quality = buildQuality(flags, missing, late, duplicate, revised, withdrawn, sequenceGaps, sequenceDuplicates, sequenceInvalid, freshnessInvalid, limited.length, raw.length, staleOnly)
  if (marketData?.status === 'STALE') quality = { ...quality, status: 'stale' }
  if (marketData?.status === 'UNAVAILABLE' || newsData?.status === 'UNAVAILABLE') {
    const unavailableFlags: AlternativeDataQualityFlag[] = [...quality.flags]
    if (!unavailableFlags.includes('missing')) unavailableFlags.push('missing')
    quality = { ...quality, status: 'unavailable', flags: unavailableFlags.sort() }
  }
  const clock = { asOf: plan.asOf, startTime, endTime, stepSec, candleCount: candles.length }
  const lineage = { sourceObservationIds: limited.map((item) => item.id), transformations: ['utc-normalize', 'asOf-window-filter', 'category-direction-provider-filter', 'event-bar-alignment', 'event-study-returns', ...(marketData ? ['canonical-binance-ohlc'] : []), ...(newsData ? ['news-provider-observations'] : [])] }
  const fixtureProvider = !marketData && !newsData && provider === fixtureAlternativeDataProvider
  const sourceMode = newsData?.status === 'UNAVAILABLE'
    ? 'UNAVAILABLE' as const
    : marketData
      ? marketData.status === 'LIVE' ? 'LIVE' as const : 'UNAVAILABLE' as const
      : newsData?.sourceMode ?? (fixtureProvider ? 'FIXTURE PLAYBACK' as const : 'OFFLINE PROVIDER' as const)
  const providerName = marketData?.provider ?? newsData?.provider ?? (fixtureProvider ? 'INITIAL_NEWS fixture provider' : 'offline provider')
  const dataVersion = marketData?.dataset ?? newsData?.dataset ?? (fixtureProvider ? 'initial-news.v1' : 'offline-provider.v1')
  const runId = `alternative-data-${digest({ plan, clock, raw, marketData, newsData })}`
  const base = {
    schemaVersion: ALTERNATIVE_DATA_SCHEMA_VERSION,
    plan,
    clock,
    candles,
    observations: limited,
    emotion: { observationCount: limited.length, bullish, bearish, neutral, score: Number(score.toFixed(4)), byCategory },
    markers,
    eventReturns: returnsFor(markers, candles, plan.horizons),
    quality,
    provenance: {
      sourceMode,
      provider: providerName,
      runId,
      ...(marketData ? { observedAt: marketData.observedAt, sequence: marketData.sequence, cursor: marketData.cursor, freshnessSec: marketData.freshnessSec, ...(marketData.error ? { error: marketData.error } : {}) } : {}),
      dataVersion,
      asOf: marketData?.asOf ?? newsData?.asOf ?? plan.asOf,
      resultHash: '',
      ...(newsData ? {
        news: {
          sourceMode: newsData.sourceMode,
          provider: newsData.provider,
          dataset: newsData.dataset,
          observedAt: newsData.observedAt,
          sequence: newsData.sequence,
          cursor: newsData.cursor,
          freshnessSec: newsData.freshnessSec,
          asOf: newsData.asOf,
          ...(newsData.error ? { error: newsData.error } : {}),
        },
      } : {}),
    },
    lineage,
    evidence: { runId, dataVersion, resultHash: '', verified: false as const, verificationNote: 'Deterministic local result; external verification not claimed.' },
  } satisfies Omit<AlternativeDataSlice, 'provenance' | 'evidence'> & { provenance: AlternativeDataSlice['provenance']; evidence: AlternativeDataSlice['evidence'] }
  const baseSlice = base as AlternativeDataSlice
  const resultHash = computeAlternativeDataResultHash(baseSlice)
  return { ...base, provenance: { ...base.provenance, resultHash }, evidence: { ...base.evidence, resultHash } }
}
export function serializeAlternativeDataSnapshot(slice: AlternativeDataSlice): string {
  const snapshot: AlternativeDataSnapshot = { snapshotVersion: 'alternative-data.snapshot.v1', snapshotId: `alternative-data-${slice.provenance.resultHash}`, slice }
  const encoded = stable(snapshot)
  if (new TextEncoder().encode(encoded).byteLength > MAX_SNAPSHOT_BYTES) throw new RangeError('snapshot exceeds limit')
  return encoded
}
export function parseAlternativeDataSlice(value: unknown): AlternativeDataSlice {
  const slice = assertObject(value, 'slice')
  const required = ['schemaVersion', 'plan', 'clock', 'candles', 'observations', 'emotion', 'markers', 'eventReturns', 'quality', 'provenance', 'lineage', 'evidence']
  if (required.some((key) => !(key in slice)) || slice.schemaVersion !== ALTERNATIVE_DATA_SCHEMA_VERSION) throw new Error('slice schema is invalid')
  const provenance = assertObject(slice.provenance, 'slice.provenance')
  const evidence = assertObject(slice.evidence, 'slice.evidence')
  if (typeof provenance.resultHash !== 'string' || typeof evidence.resultHash !== 'string' || evidence.verified !== false) throw new Error('slice provenance is invalid')
  return slice as unknown as AlternativeDataSlice
}
export function restoreAlternativeDataSnapshot(encoded: string): AlternativeDataSlice {
  if (typeof encoded !== 'string' || encoded.length === 0 || new TextEncoder().encode(encoded).byteLength > MAX_SNAPSHOT_BYTES) throw new RangeError('snapshot exceeds limit')
  let parsed: unknown
  try { parsed = JSON.parse(encoded) } catch { throw new Error('snapshot JSON is invalid') }
  const snapshot = assertObject(parsed, 'snapshot')
  if (snapshot.snapshotVersion !== 'alternative-data.snapshot.v1' || !('slice' in snapshot)) throw new Error('snapshot schema is invalid')
  const slice = parseAlternativeDataSlice(snapshot.slice)
  const expected = computeAlternativeDataResultHash(slice)
  if (expected !== slice.provenance.resultHash || slice.evidence.resultHash !== expected) throw new Error('snapshot hash mismatch')
  return slice
}

