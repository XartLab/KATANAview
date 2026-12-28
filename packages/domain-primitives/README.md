# `@katanaview/domain-primitives`

Zero-dependency TypeScript domain primitives, branded monetary/quantity types, typed `Result<T, TradingError>` errors, and binary ABI schemas shared across pure cores and worker rings (see [ADR 0029](../../docs/architecture/adr/0029-gateway-lock-and-risk-live-in-the-service.md)).

## Responsibilities

- Branded numeric types (`TickPrice`, `LotQty`, `Notional`, `TimestampMs`) preventing unit mix-ups.
- Typed `Result` / `TradingError` helpers and fixed-layout binary schemas for cross-worker / WASM rings.
- Strict purity: standalone bottom layer, zero `node:*` or DOM dependencies, `"sideEffects": false`.

## Commands

```bash
pnpm --filter @katanaview/domain-primitives typecheck
pnpm --filter @katanaview/domain-primitives test
```
