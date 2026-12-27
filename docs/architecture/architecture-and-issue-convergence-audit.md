# Architecture and Issue Convergence Audit (2026-12-27)

Empirical snapshot of `XartLab/KATANAview` (`main` @ `8e2c024d8`, full 1,824-issue and 1,476-PR GitHub history) and the unified architecture convergence stack.

## 1. Architecture Summary

- **Pure package core (`packages/*`)**: zero inter-package 2-cycles across all 20 workspace packages; strict compiler flags (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `isolatedDeclarations`, `erasableSyntaxOnly`, `verbatimModuleSyntax`) are enforced on the newly unified frontier packages (`@katanaview/domain-primitives`, `@katanaview/orderflow-wasm`, `@katanaview/book-wasm`, `@katanaview/replay-engine`, `@katanaview/rfq-core`, `@katanaview/options`, `@katanaview/options-wasm`).
- **Application layer coupling (`src/`)**: static import analysis identified 4 bidirectional 2-cycles inside `src/`, led by `src/panels` <-> `src/core_shell` (1,489 vs 149 edges). See [boundaries](./boundaries.md) and [modules](./modules.md) for enforced layer rules.
- **Debt ratchet**: ceilings are locked in [ratchet-baseline.json](../../scripts/ratchet-baseline.json) (`explicitAny <= 5`, `asUnknownAs <= 103`, `lintDisable <= 508`, `rawJsonParse <= 158`, `filesOver500Loc <= 162`, `tsIgnoreOrNoCheck == 0`).

## 2. Issue Convergence Dynamics

| Window | Inflow (`lambda`, issues/wk) | Outflow (`mu`, issues/wk) | Traffic Intensity (`rho = lambda/mu`) | Regime |
| --- | ---: | ---: | ---: | --- |
| Overall (82.5d) | 154.76 | 65.00 | 2.38 | Divergent |
| Last 30d | 102.67 | 29.40 | 3.49 | Divergent |
| Last 14d | 86.00 | 48.00 | 1.79 | Divergent |
| Last 7d | 94.00 | 49.00 | 1.92 | Divergent |

Key structural findings from the 1,058 open issues:

1. **Survival bifurcation**: closed issues resolve quickly (median 0.44d, p90 11.08d; 666/766 closed via merged PR), while open issues accumulate with median age 43.3d (p90 64.5d; 407 open >= 60d).
2. **Milestone freeze**: `M01`-`M15` hold 467 open issues at 60.0-64.9d median age with near-zero 14d movement (`+0 / -1`); `UNASSIGNED` holds 591 open issues (55.9%) and absorbs 100% of recent inflow.
3. **PR close-yield decay**: merged PRs closing at least one issue dropped from 87.4% (2026-10-26 week) to 30.1%-36.4% in late December.
4. **Convergent partition**: 753/1,058 open issues (71.2%) fall into parkable/deferrable buckets (`B1` Blocked/Waiting 288, `B7` Stale Unassigned >= 30d 426, `B5` Extended M09-M15 39), leaving 305 active core items aligned with [completion-plan.md](../product/completion-plan.md) and [journeys.md](../product/journeys.md).

## 3. Operational Tooling

- Run `pnpm audit:convergence -- --input=<issues.json>` (or set `GITHUB_TOKEN`) via [audit-issue-convergence.mjs](../../scripts/audit-issue-convergence.mjs) to compute live queueing metrics, frozen milestones, and a read-only `--dry-run` pruning plan.
- PR and feature-request templates now prompt for explicit `Closes #NNN`, release-gate journey scope, and parent umbrella linkage to restore PR close yield and cap unassigned intake.
- Institutional RFQ/options parity tracking lives in [institutional.md](../parity/institutional.md).
