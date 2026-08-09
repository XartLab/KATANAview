## 1. Regression Contract

- [x] 1.1 Add deterministic gateway tests for shared lock transitions, P0 fail-closed verdicts, source ordering and bounded audit retention (`pnpm vitest run lib/execution-gateway.test.ts`).
- [x] 1.2 Add TradingTerminal policy tests for read-only default, explicit broker opt-in, option sanitization and non-trading option preservation (`pnpm vitest run packages/tv-chart/src/trading-terminal-policy.test.ts`).
- [x] 1.3 Add panel-registry integration assertions proving DOM, Trade Ticket and TV Terminal receive the same gateway (`pnpm vitest run components/terminal/panel-registry.test.ts`).

## 2. Execution Authority

- [x] 2.1 Implement the per-Terminal external-store Execution Gateway over `RiskGate`, including a bounded source-tagged attempt audit.
- [x] 2.2 Create one gateway in `Terminal`, route global trading hotkeys through it and inject it through `PanelContext`.
- [x] 2.3 Replace DOM and Trade Ticket private lock state with the shared gateway and remove the duplicate Trade Ticket window-level trading hotkey listener.

## 3. TradingView Safety Boundary

- [x] 3.1 Implement a pure TradingTerminal policy that strips broker/feature escape hatches and disables trading features when no broker is explicit.
- [x] 3.2 Change `TradingTerminal` to read-only by default while preserving explicit `brokerFactory` and `brokerMode="mock"` opt-in.
- [x] 3.3 Show the shared locked/read-only state in the KATANA TV panel and repair package-local TypeScript verification.

## 4. Evidence and Documentation

- [x] 4.1 Document the explicit mock-broker migration and update ATAS/TradingView compatibility evidence without overstating positive execution support.
- [x] 4.2 Run targeted tests, package typecheck, `pnpm test`, `pnpm build`, Sentrux and Code Intel; record any residual gaps in the change and Local Markdown issue.

## Verification Evidence

- Targeted contract tests: 3 files / 20 tests passed.
- Package and application typecheck: `pnpm --filter @katana/terminal typecheck` and `pnpm exec tsc --noEmit --pretty false` passed.
- Full regression: `pnpm test` passed 38 files / 529 tests.
- Production build: `pnpm build` passed; the optional vendor sync reported the documented non-blocking absence of the sibling TradingView vendor source.
- Browser smoke at `http://localhost:3100/`: TV panel showed the shared locked/read-only notice; DOM unlock/relock propagated to the TV indicator; browser console had zero errors; the smoke panel was removed afterward.
- Sentrux gate/check passed with no new cycles, coupling or god files. The live session wrapper sampled `4486 → 4445`, while the immediately following authoritative normal pipeline measured `4486 → 4491`, `noDegradation=True`, with zero Sentrux failure/debt records; the discrepancy is retained as a tool-sampling caveat rather than hidden.
- Code Intel normal artifact: `20260713-175203`, 7 passed / 0 failed, hospital amber 76 for known modernization debt, and no immediate action required for this change.

Residual product gaps are intentional non-goals: no positive PAPER/Replay execution, canonical account/order read model, durable audit export, coherent replay timeline or gateway-backed TradingView Broker API adapter exists yet.
