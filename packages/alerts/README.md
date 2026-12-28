# `@katanaview/alerts`

Pure, zero-host price-alert core shared by the workbench frontend and `@katanaview/service` (see [ADR 0041](../../docs/architecture/adr/0041-alerts-judged-in-local-service.md)).

## Responsibilities

- Alert condition schemas, encoding/decoding, validation, and trigger evaluation (`judge.ts`).
- Strict browser/Node purity: no `node:*` imports, no DOM globals, `"sideEffects": false`.

## Commands

```bash
pnpm --filter @katanaview/alerts typecheck
pnpm --filter @katanaview/alerts test
```
