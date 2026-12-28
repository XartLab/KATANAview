# `@katanaview/service`

Local Node service bound to `127.0.0.1` providing market connectors, historical data warehouse, single execution gateway, extension pack loader, and MCP/Agent endpoints (see [Local Service architecture](../../docs/architecture/local-service.md)).

## Responsibilities

- Exchange adapters (`exchanges/`), historical Parquet/DuckLake warehouse (`warehouse/`), trading ops & SQLite store (`trading/`), encrypted secrets vault (`secrets/`), and extension pack registry (`packs/`).
- Strictly isolated from frontend bundles (`frontend-not-service`); `packs/` is barred from importing trading/ledger/secrets internals (`packs-no-trading-internals`).

## Commands

```bash
pnpm --filter @katanaview/service typecheck
pnpm --filter @katanaview/service test
```
