## Context

`RiskGate.evaluateIntent` is a pure P0 rejection policy, not a runtime authority. Terminal global hotkeys, every DOM instance and every Trade Ticket instance currently own separate lock state. TradingView bypasses all of them because `TradingTerminal` installs `createMockBroker` by default; the generic `options` object is spread last and can inject another broker factory.

No real-money network sink exists today, so this change can establish the boundary while execution is still fail-closed. Code Intel identifies `Terminal` as the top hotspot (CC=164), therefore the runtime belongs in a separate module and Terminal only creates/injects it.

## Goals / Non-Goals

**Goals:**

- One lock and one execution-intent authority per terminal instance.
- Identical P0 policy and bounded audit evidence across DOM, Trade Ticket and global hotkeys.
- A read-only-by-default TradingView wrapper that cannot gain a broker through generic options.
- Explicit, testable mock-broker opt-in for package demos without enabling it in KATANAview.
- An interface that can later accept account and replay context without putting execution logic in UI components.

**Non-Goals:**

- Positive PAPER or Replay execution, matching, persistence or account read models.
- Real broker adapters, credentials or network order routing.
- A coherent replay market-data timeline or TradingView kd-feed adapter.
- Resolving DOM/Positions/TV fixture read-model divergence.
- Browser E2E infrastructure; this slice locks deterministic policy and integration seams first.

## Decisions

### 1. Use a per-Terminal external-store gateway

Add `lib/execution-gateway.ts` with `createExecutionGateway()`. The gateway owns a `TradingLockState`, a monotonically increasing attempt sequence and a bounded audit ring. It exposes stable `getSnapshot`, `subscribe`, `submit`, `unlock` and `relock` methods.

Terminal creates one gateway with lazy state initialization and observes it through `useSyncExternalStore`. Panels receive the same object through `PanelContext` and subscribe independently. This avoids a process-global singleton that could leak state across SSR requests or multiple terminal mounts.

Alternative rejected: keep React state in `Terminal` and pass callbacks. That centralizes the current lock but couples audit and future account execution logic back into the highest-complexity component.

### 2. Keep RiskGate as policy, not orchestration

The gateway calls existing `evaluateIntent` and returns its verdict. `risk-gate.ts` remains the source of P0 policy, confirmation-token semantics and lock transitions. The gateway adds source identity, ordering, retention and shared ownership without duplicating policy.

The submission contract includes `source: dom | trade_ticket | hotkey | tv_terminal`. Account, market-data and replay session references are deliberately not invented in this change; the next runtime change must add them as explicit, independent values rather than a single overloaded mode.

### 3. Remove panel-owned lock state and duplicate trading hotkey dispatch

DOM and Trade Ticket consume the injected gateway snapshot and call gateway transitions. Their local UI verdict state may remain view-local, but policy and lock ownership do not. Trade Ticket removes its second `window` trading-key listener; the existing terminal-level HotkeyRegistry becomes the only keyboard dispatch path, preventing double evaluation and replay-guard bypass.

### 4. Make TradingTerminal broker capability explicit

Add a pure `trading-terminal-policy.ts` that resolves broker mode, features and sanitized widget options. Default mode is disabled. A dedicated `brokerFactory` is authoritative; built-in mock mode is enabled only by `brokerMode="mock"`.

When no broker exists, the resolver strips broker-backed features from enabled features and unions them into disabled features. It removes `broker_factory`, `broker_config`, `enabled_features` and `disabled_features` from generic `options` at runtime. The component adds authoritative broker and feature fields after sanitized options, so spread order cannot reopen the boundary.

Alternative rejected: only make `brokerFactory` required in TypeScript. JavaScript callers, type assertions and `options` can bypass a type-only constraint.

### 5. Preserve mock broker as an explicit test utility

`createMockBroker` remains exported. Existing demo consumers must construct a stable factory or use explicit mock mode; KATANAview does neither in this change. This is a deliberate safety-breaking default change for consumers that previously relied on implicit mock fills.

### 6. Repair package-local TypeScript verification

`packages/tv-chart/tsconfig.json` currently extends a nonexistent root file. Replace it with a small self-contained config matching the repository target/module/JSX settings so package policy tests and `pnpm --filter @katana/terminal typecheck` become authoritative.

## Risks / Trade-offs

- **[TV trading chrome disappears in KATANA P0]** → This is intended until a gateway-backed Broker API adapter exists; the panel shows an explicit locked/read-only safety indicator.
- **[Existing external package demo silently loses mock trading]** → Document the explicit mock opt-in and keep `createMockBroker` exported.
- **[PanelContext change overlaps the active registry refactor]** → Keep the edit limited to one capability field and explicit props for the three trading surfaces; preserve unrelated registry changes.
- **[Audit ring is not durable evidence]** → Treat it as runtime acceptance evidence only. Persistence and run-evidence export belong to the Replay Account program.
- **[Removing Ticket hotkey listener changes panel-local mode-flag hotkeys]** → Mouse controls remain; global mode-flag semantics are deferred until a single trade-mode authority is specified. Order submission safety takes priority over duplicated dispatch.

## Migration Plan

1. Add failing gateway and TV policy tests.
2. Implement the independent gateway and policy modules.
3. Inject the gateway through Terminal/PanelContext and remove private panel locks plus duplicate Ticket trading-key listener.
4. Switch TradingTerminal to read-only default and make mock explicit.
5. Update TV package documentation, compatibility matrix and Local Markdown evidence.
6. Run targeted tests, package typecheck, full tests/build, Sentrux and Code Intel.

Rollback is code-only: restore the prior wrapper and panel props. No persisted workspace schema or account data changes in this slice.

## Open Questions

- The next change must decide the canonical account identity/read model before any positive Replay execution is enabled.
- The existing replay-wide trading-hotkey block conflicts with future Replay Account trading and must later become an account + session binding + lock decision.
