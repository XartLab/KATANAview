# `@katanaview/options`

Pure, zero-host option calculations shared by the workbench frontend and `@katanaview/service` (#2448).
Units, failure semantics and invalid-value conventions are in [docs/architecture/options.md](../../docs/architecture/options.md);
no ADR covers this package.

## Responsibilities

- Black-76 price, implied volatility and Greeks; multi-leg payoff and scenario grid; dealer gamma exposure; skew readings; realized volatility.
- Entry point: `src/index.ts`. No public function returns `Infinity` or `NaN`.
- Strict browser/Node purity: no `node:*` imports, no DOM globals, `"sideEffects": false`.

## Commands

```bash
pnpm --filter @katanaview/options typecheck
pnpm --filter @katanaview/options test
```
