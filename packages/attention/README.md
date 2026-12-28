# `@katanaview/attention`

Pure attention-routing and interruption-budget core shared by the workbench frontend and `@katanaview/service` (see [ADR 0057](../../docs/architecture/adr/0057-adaptive-attention-router.md)).

## Responsibilities

- Event scoring, channel routing decisions, hourly interruption budget dual control, and handling probability counters.
- Strict browser/Node purity: no `node:*` imports, no DOM globals, `"sideEffects": false`.

## Commands

```bash
pnpm --filter @katanaview/attention typecheck
pnpm --filter @katanaview/attention test
```
