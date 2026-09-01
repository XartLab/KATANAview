## 1. Contract and deterministic fixture

- [x] 1.1 Add formal alternative-data types and bounded parsing helpers.
- [x] 1.2 Add stable UTC eventTime to INITIAL_NEWS and optional fixed candle end time.
- [x] 1.3 Implement provider seam, filters, quality diagnostics, emotion aggregation, markers and T+1/T+3/T+5 returns.
- [x] 1.4 Normalize observedAt UTC, sequence/cursor and freshnessSec; detect sequence gaps/duplicates and invalid freshness.

## 2. Snapshot and HTTP

- [x] 2.1 Implement deterministic snapshot serialize/restore with provenance, lineage and evidence.
- [x] 2.2 Add POST slices and POST/GET snapshots with bounded validation and no-store/error responses.

## 3. Behavior evidence

- [x] 3.1 Add tests for UTC/asOf determinism, alignment, filters and quality flags.
- [x] 3.2 Add tests for horizons, snapshot roundtrip, provenance and HTTP boundaries.
- [x] 3.3 Run focused tests and TypeScript check; record Code Intel baseline limitations if any.

## Verification record

- Focused command: `pnpm vitest run scripts/verify-alternative-data.test.ts` — 8 tests passed.
- Read-only shadow command: `pnpm verify:alternative-data`; without `ALTERNATIVE_DATA_SHADOW_URL`, observed `status=unavailable`, `writes=false`, `sourceMode=UNAVAILABLE` (not a production pass).
- `package.json` retains `predev`, `dev`, `prebuild`, `verify:alternative-data`, `build`, `start`, and `test`.
