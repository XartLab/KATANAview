# `@katanaview/execution`

Pure execution gateway, trade-lock enforcement, margin and A-share rule guards, and venue interfaces (see [ADR 0006](../../docs/architecture/adr/0006-single-execution-gateway.md) and [ADR 0029](../../docs/architecture/adr/0029-gateway-lock-and-risk-live-in-the-service.md)).

## Responsibilities

- Single execution gateway enforcing pre-trade risk limits, trade locks, and venue dispatch.
- Depends only on `@katanaview/ledger` and `@katanaview/market/wire`; excluded from frontend production bundles (`frontend-not-execution`).

## Commands

```bash
pnpm --filter @katanaview/execution typecheck
pnpm --filter @katanaview/execution test
```
