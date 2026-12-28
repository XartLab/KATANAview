# `@katanaview/desktop`

Electron desktop shell wrapping the KATANAview workbench and local service (see [Desktop guide](../../docs/contributing/desktop.md) and [ADR 0008](../../docs/architecture/adr/0008-desktop-follows-openalice-approach.md)).

## Responsibilities

- Launches and supervises `@katanaview/service`, manages desktop window lifecycle, native menus, and packaging (`electron-builder`).
- Isolated outside the frontend dependency graph (`frontend-not-service` / `desktop-standalone`).

## Commands

```bash
pnpm --filter @katanaview/desktop typecheck
pnpm --filter @katanaview/desktop test
pnpm --filter @katanaview/desktop build
```
