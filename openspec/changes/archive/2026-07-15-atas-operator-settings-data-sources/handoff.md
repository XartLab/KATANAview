# Handoff

## Current State

- Change id: `atas-operator-settings-data-sources`
- Status: complete; archived as `2026-07-15-atas-operator-settings-data-sources`
- Phase: Stage 7, archive

## Scope

Truthful lane status, fixed external-data health/settings, compact operator chrome, and shared settings-control hardening. Rust runtime, historical replay storage, true depth, and robot overlays remain separate implementation stages.

## Verification

Automated tests, typecheck, production build, strict OpenSpec, Python syntax, HTTP smoke, 1600/1280 viewport checks, settings keyboard behavior, and the required 10-minute hot-panel soak pass. The dev server is running on port 3000; see `qa.md`.

## Next implementation stage

The immediate next frontend stage is the ATAS-style order-flow desk composition: make the native order-flow chart the primary view, keep TradingView as an optional secondary tab, and make reset restore the selected template. The canonical Rust provider/event runtime and historical replay store remain the following backend stage.
