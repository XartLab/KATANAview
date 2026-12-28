# `@katanaview/script`

Indicator and strategy script runtime compiling AssemblyScript to constrained WebAssembly modules (see [ADR 0036](../../docs/architecture/adr/0036-indicator-scripts-compile-to-wasm.md)).

## Responsibilities

- Lightweight root entry (`@katanaview/script`) exporting data contracts (`BAR_FIELDS`, `ScriptObject`, `StrategyIntent`, canonical `SCRIPT_WASM_IMPORTS`).
- Compiler and execution engine (`@katanaview/script/engine`) kept out of main-thread bundles and run inside browser/service workers.

## Commands

```bash
pnpm --filter @katanaview/script typecheck
pnpm --filter @katanaview/script test
```
