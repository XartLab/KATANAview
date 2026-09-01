# Alternative data verification

The contract harness in `lib/alternative-data-verification.ts` is intentionally live-like, not production data. It fixes a sequence of observations covering delayed availability, duplicate/revision, withdrawal, and freshness metadata. `lib/alternative-data-verification.test.ts` verifies event-time/as-of filtering, OHLC alignment, event-study horizons, emotion aggregation, and snapshot tamper detection/recovery.

## Read-only shadow verification

`pnpm verify:alternative-data` runs `scripts/verify-alternative-data.mjs`. The vendor-neutral shadow envelope validates:

- `sourceMode` (and rejects `FIXTURE PLAYBACK`), `observedAt` as a UTC `Z` timestamp, non-empty `provider`/`dataset`;
- non-negative finite `freshnessSec` and strictly increasing `sequence` (single value or sequence array);
- optional observations, including `instrumentRef` consistency, UTC `eventTime`/`availableTime`/`effectiveTime`/`asOf`, and `eventTime <= availableTime`, `effectiveTime`, and `asOf`;
- optional candles, including finite OHLC values and the OHLC invariant (`high` is the maximum and `low` is the minimum).

The command prints `status=pass`, `status=fail`, or `status=unavailable` as JSON and always includes `writes=false`; it performs only a read-only HTTP GET and never writes, trades, or replaces fixtures. Invalid JSON or a failed contract returns `fail` with exit code 2. Network errors, non-2xx responses, and an unconfigured endpoint return `unavailable` with exit code 0. `sourceMode` is never reported as `FIXTURE PLAYBACK`.

Evidence: `pnpm vitest run scripts/verify-alternative-data.test.ts` — 8 tests passed. With no `ALTERNATIVE_DATA_SHADOW_URL`, `pnpm verify:alternative-data` produced `status=unavailable`, `writes=false`, `sourceMode=UNAVAILABLE`; this is a credential/permission blocker, not a production pass. A permitted endpoint plus its required credentials/licence/terms-of-use approval is required for production verification.

`package.json` retains the restored `predev` and `dev` scripts, alongside `prebuild`, `verify:alternative-data`, `build`, `start`, and `test`.
