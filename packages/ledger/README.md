# `@katanaview/ledger`

Pure trading ledger core tracking accounts, fills, positions, round-trip trades, pre-trade plans, and daily NAV (see [ADR 0029](../../docs/architecture/adr/0029-gateway-lock-and-risk-live-in-the-service.md)).

## Responsibilities

- Deterministic state transitions, round-trip attribution, initial-risk (`R`) tracking, and `LedgerPort` persistence interface.
- Standalone bottom layer with zero `node:*` or DOM dependencies, `"sideEffects": false`.

## Commands

```bash
pnpm --filter @katanaview/ledger typecheck
pnpm --filter @katanaview/ledger test
```
