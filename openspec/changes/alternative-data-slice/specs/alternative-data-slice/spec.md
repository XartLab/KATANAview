## ADDED Requirements

### Requirement: Formal event observation and quality

Alternative data observations SHALL carry an instrument reference richer than a bare code, ISO UTC `eventTime`, `availableTime`, `effectiveTime`, `asOf`, and normalized UTC `observedAt`. They SHALL carry a non-negative freshness in seconds plus provider `sequence` and/or `cursor`, explicit timezone, category, direction, bounded impact, source, revision/withdrawal state, and quality flags. Slice quality SHALL be one of `complete`, `partial`, `stale`, or `unavailable`, with explicit missing/late/duplicate/revised diagnostics; non-monotonic, repeated, or gapped sequences and invalid freshness SHALL also be visible in quality.

#### Scenario: Fixture observation is auditable

- **WHEN** a bounded slice is built from the fixture provider
- **THEN** every observation has a venue-qualified instrument reference, stable UTC event/availability/observation timestamps, sequence/cursor and non-negative freshness, and the result identifies its source and quality without claiming live data

#### Scenario: Quality flags survive aggregation

- **WHEN** observations are missing, late, duplicated, revised, withdrawn, out of sequence, or have negative/non-finite freshness relative to `asOf`
- **THEN** the slice reports the corresponding diagnostics and a quality state that is no better than `partial`/`stale` as appropriate

### Requirement: Fixed-clock bounded slice

A `SlicePlan` SHALL be bounded by supported timeframe, UTC `asOf`, category/direction/source filters, observation count, and supported horizons. OHLC candles and event markers SHALL use the same fixed as-of candle clock; marker authority is `eventTime` and `barTime`, not `candleIndex`.

#### Scenario: Repeated plan is deterministic

- **WHEN** the same plan and provider data are evaluated twice
- **THEN** candle times, events, aggregates, markers, returns, provenance hashes, and serialized snapshots are byte-for-byte stable

#### Scenario: Boundary filters exclude invalid events

- **WHEN** an event is outside the candle window or after `asOf`, or does not match plan filters
- **THEN** it is excluded without shifting the candle clock or producing an out-of-range marker

### Requirement: News sentiment and event returns

The slice SHALL aggregate selected news observations into directional emotion summaries, expose event markers with `eventTime`/`barTime`, and report pre-event and T+1/T+3/T+5 post-event returns from the fixed OHLC series. It SHALL remain analysis-only and SHALL NOT emit forecast or execution instructions.

#### Scenario: Event horizons are reproducible

- **WHEN** an eligible event has enough candles after its bar
- **THEN** the result contains deterministic T+1, T+3, and T+5 returns; unavailable horizons are explicitly marked rather than fabricated

### Requirement: Snapshot and provenance contract

Snapshot serialization and restoration SHALL be deterministic pure functions, preserve schema, plan, slice, provenance, lineage, and evidence fields, and reject malformed or oversized payloads. No snapshot function SHALL write to disk or claim that evidence has been externally verified.

#### Scenario: Snapshot roundtrip

- **WHEN** a valid slice is serialized and restored
- **THEN** restoring the serialized bytes yields an equivalent slice and re-serializing yields identical bytes

### Requirement: HTTP contract

`POST /api/alternative-data/slices` SHALL validate JSON body and bounded plan input and return a fixture-backed slice. `POST /api/alternative-data/snapshots` SHALL accept a valid slice or serialized snapshot and return a stable id; `GET /api/alternative-data/snapshots?id=...` SHALL restore only an in-memory snapshot. Invalid JSON, missing fields, unsupported values, oversized input, and unknown ids SHALL return explicit 4xx statuses. Responses SHALL be `no-store` and no endpoint SHALL contact a real provider or trading surface.

#### Scenario: Bounded HTTP lifecycle

- **WHEN** an operator posts a valid plan, stores the returned slice, and then gets its snapshot id
- **THEN** each response is `no-store`, invalid or oversized input is rejected with 400/413, and unknown snapshot ids return 404 without contacting a real provider or trading surface
