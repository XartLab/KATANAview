## 1. Contract and fixture

- [x] 1.1 Reuse `INITIAL_NEWS` and `generateCandles` in `lib/news-analysis.ts` without external/ML dependencies.
- [x] 1.2 Define explicit `NewsAnalysisEvent` fields: `headline`, `source`, `time`, `category`, impact and marker index.
- [x] 1.3 Keep `FIXTURE PLAYBACK` provenance and disclose deterministic non-ML forecast method.

## 2. Read-only API

- [x] 2.1 Implement `GET /api/news-analysis?symbol=<品种代码>&timeframe=1D|5D|1M|1Y`.
- [x] 2.2 Return 400 for missing symbol or unsupported timeframe; keep response no-store.
- [x] 2.3 Ensure marker indices are bounded by generated candle count and forecast probability is `[0,1]`.

## 3. Terminal integration

- [x] 3.1 Implement the five-capability NewsFeed in `components/terminal/news-feed.tsx`: timeframe toolbar, impact detail, range explanation, similar events and forecast, with loading/empty/error states.
- [x] 3.2 Overlay API-backed event markers in `components/terminal/price-chart.tsx`; clamp marker position and dispatch `news-event-selected` for NewsFeed coordination.
- [x] 3.3 Register NewsFeed in `components/terminal/panel-registry.tsx` and route its symbol from `groupQuotes.A` (主联动组); retain chart quote symbol behavior.
- [x] 3.4 Add fixture/source badge, direction/state/focus-visible styles in `app/terminal.css` using existing semantic tokens; do not alter transaction-lock styles.
- [x] 3.5 Verify frontend contract evidence with `components/terminal/news-feed.test.ts` and `components/terminal/panel-registry.test.ts` (current run: 18 Vitest tests; seven NewsFeed tests and eleven registry tests).

## 4. Verification and documentation

- [x] 4.1 Add domain tests for all five capabilities, positive/negative classification, explicit event fields, 1Y, marker bounds and probability bounds.
- [x] 4.2 Add API tests for success, validation, 1Y, marker bounds and probability bounds.
- [x] 4.3 Update compatibility matrix with event interaction and source-badge rules.
- [x] 4.4 Record current evidence and real-provider decision gaps in `.scratch/pokie-ticker-news-analysis/map.md`.

## Verification Evidence

- `pnpm exec vitest run lib/news-analysis.test.ts app/api/news-analysis/route.test.ts` — 2 files / 7 tests passed after contract hardening.
- `pnpm exec vitest run components/terminal/news-feed.test.ts components/terminal/panel-registry.test.ts` — 2 files / 18 tests passed (NewsFeed 7, registry 11).
- Source evidence: `lib/news-analysis.ts`, `app/api/news-analysis/route.ts`, `lib/market-data.ts` (`INITIAL_NEWS`, `generateCandles`), `components/terminal/news-feed.tsx`, `components/terminal/price-chart.tsx`, `components/terminal/panel-registry.tsx`, `app/terminal.css`.

Remaining work is intentionally outside this R1: real provider entitlement and schema, event-time alignment, historical event index, ML/backtest evaluation, live delivery and any execution integration.
